/* VisionFit client-side 2-photo body scanner.
   MediaPipe Pose Landmarker + selfie segmentation run in the browser.
   Calipers snap to body edges; circumferences use ellipse math from front + side widths. */
(function (global) {
  const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs';
  const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm';
  const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
  const POSE_LITE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  const SEG_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';

  const LEVELS = ['shoulder', 'chest', 'waist', 'hips', 'thigh', 'bicep', 'forearm', 'wrist'];
  const MEASURE_LABELS = {
    shoulders: 'Shoulders', chest: 'Chest', waist: 'Waist', hips: 'Hips',
    bicep: 'Bicep', forearm: 'Forearm', wrist: 'Wrist', thigh: 'Thigh'
  };

  let modelsPromise = null;
  let poseLandmarker = null;
  let imageSegmenter = null;

  const state = {
    heightCm: 168,
    sex: 'female',
    overlay: true,
    cutout: false,
    status: 'idle',
    error: '',
    views: { front: null, side: null },
    measures: null
  };

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

  function ellipseCircumference(widthCm, depthCm) {
    const a = Math.max(0.4, widthCm / 2);
    const b = Math.max(0.4, depthCm / 2);
    return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  }

  function rfmBodyFat(heightCm, waistCm, sex) {
    if (!heightCm || !waistCm) return null;
    const ratio = heightCm / waistCm;
    const value = sex === 'male' ? 64 - 20 * ratio : 76 - 20 * ratio;
    return clamp(value, 3, 60);
  }

  async function loadImage(src) {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not read that photo.'));
      img.src = src;
    });
    if (img.decode) try { await img.decode(); } catch (_) {}
    return img;
  }

  function drawToCanvas(img, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return canvas;
  }

  async function createLandmarker(vision, model, delegate) {
    const { PoseLandmarker } = await import(VISION_CDN);
    return PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: model, delegate },
      runningMode: 'IMAGE',
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4
    });
  }

  async function createSegmenter(vision, delegate) {
    const { ImageSegmenter } = await import(VISION_CDN);
    return ImageSegmenter.createFromOptions(vision, {
      baseOptions: { modelAssetPath: SEG_MODEL, delegate },
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: true
    });
  }

  function withTimeout(promise, ms, message) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), ms);
      promise.then(value => { clearTimeout(timer); resolve(value); }, err => { clearTimeout(timer); reject(err); });
    });
  }

  function hasWebGL() {
    try {
      const canvas = document.createElement('canvas');
      return !!(canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
    } catch (_) {
      return false;
    }
  }

  async function ensureModels() {
    if (poseLandmarker && imageSegmenter) return;
    if (modelsPromise) return modelsPromise;
    modelsPromise = (async () => {
      state.status = 'loading';
      const { FilesetResolver } = await import(VISION_CDN);
      const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
      const delegates = hasWebGL() ? ['GPU', 'CPU'] : ['CPU'];
      const models = [POSE_MODEL, POSE_LITE];
      let lastError = null;
      for (const model of models) {
        for (const delegate of delegates) {
          try {
            poseLandmarker = await withTimeout(createLandmarker(vision, model, delegate), 20000, 'Pose model timed out');
            imageSegmenter = await withTimeout(createSegmenter(vision, delegate), 20000, 'Segmentation model timed out');
            lastError = null;
            break;
          } catch (err) {
            lastError = err;
            try { poseLandmarker && poseLandmarker.close(); } catch (_) {}
            try { imageSegmenter && imageSegmenter.close(); } catch (_) {}
            poseLandmarker = imageSegmenter = null;
          }
        }
        if (poseLandmarker && imageSegmenter) break;
      }
      if (!poseLandmarker || !imageSegmenter) {
        modelsPromise = null;
        throw lastError || new Error('Could not start the on-device scanner.');
      }
    })();
    return modelsPromise;
  }

  function maskFromResult(result, width, height) {
    const mask = new Uint8Array(width * height);
    const category = result.categoryMask;
    const confidence = result.confidenceMasks && result.confidenceMasks[0];
    if (confidence) {
      const data = confidence.getAsFloat32Array();
      const mw = confidence.width, mh = confidence.height;
      for (let y = 0; y < height; y++) {
        const sy = Math.min(mh - 1, Math.round(y * (mh - 1) / Math.max(1, height - 1)));
        for (let x = 0; x < width; x++) {
          const sx = Math.min(mw - 1, Math.round(x * (mw - 1) / Math.max(1, width - 1)));
          mask[y * width + x] = data[sy * mw + sx] >= 0.45 ? 1 : 0;
        }
      }
    } else if (category) {
      const data = category.getAsUint8Array();
      const mw = category.width, mh = category.height;
      for (let y = 0; y < height; y++) {
        const sy = Math.min(mh - 1, Math.round(y * (mh - 1) / Math.max(1, height - 1)));
        for (let x = 0; x < width; x++) {
          const sx = Math.min(mw - 1, Math.round(x * (mw - 1) / Math.max(1, width - 1)));
          mask[y * width + x] = data[sy * mw + sx] > 0 ? 1 : 0;
        }
      }
    }
    if (category) category.close();
    if (result.confidenceMasks) result.confidenceMasks.forEach(m => m.close());
    return mask;
  }

  function fallbackMask(canvas) {
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const pix = ctx.getImageData(0, 0, width, height).data;
    const mask = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
      const r = pix[p], g = pix[p + 1], b = pix[p + 2];
      const light = r > 242 && g > 242 && b > 242;
      mask[i] = light ? 0 : 1;
    }
    return mask;
  }

  function bounds(mask, w, h) {
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!mask[y * w + x]) continue;
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (!count) return { minX: 0, minY: 0, maxX: w - 1, maxY: h - 1, count: 0 };
    return { minX, minY, maxX, maxY, count };
  }

  function rowSpan(mask, w, h, y, x0, x1) {
    y = clamp(Math.round(y), 0, h - 1);
    x0 = clamp(Math.round(x0), 0, w - 1);
    x1 = clamp(Math.round(x1), 0, w - 1);
    if (x1 < x0) [x0, x1] = [x1, x0];
    let left = null, right = null;
    for (let x = x0; x <= x1; x++) {
      if (!mask[y * w + x]) continue;
      if (left == null) left = x;
      right = x;
    }
    if (left == null) return null;
    return { left, right, y };
  }

  function localSpan(mask, w, h, y, cx, maxHalf) {
    const span = rowSpan(mask, w, h, y, cx - maxHalf, cx + maxHalf);
    if (span) return span;
    return { left: cx - maxHalf * 0.35, right: cx + maxHalf * 0.35, y };
  }

  function torsoSpan(mask, w, h, y, cx, bodyHalf) {
    const span = rowSpan(mask, w, h, y, cx - bodyHalf, cx + bodyHalf);
    if (span) return span;
    return localSpan(mask, w, h, y, cx, bodyHalf);
  }

  function inwardEdges(mask, w, h, y, cx, leftLimit, rightLimit) {
    y = clamp(Math.round(y), 0, h - 1);
    cx = clamp(Math.round(cx), 0, w - 1);
    leftLimit = clamp(Math.round(leftLimit), 0, w - 1);
    rightLimit = clamp(Math.round(rightLimit), 0, w - 1);
    let left = cx, right = cx;
    while (left > leftLimit && mask[y * w + (left - 1)]) left--;
    while (right < rightLimit && mask[y * w + (right + 1)]) right++;
    if (!mask[y * w + cx]) {
      const fallback = rowSpan(mask, w, h, y, leftLimit, rightLimit);
      if (fallback) return fallback;
    }
    return { left, right, y };
  }

  function narrowest(mask, w, h, y0, y1, cx, bodyHalf) {
    let best = null;
    const start = Math.round(Math.min(y0, y1)), end = Math.round(Math.max(y0, y1));
    for (let y = start; y <= end; y++) {
      const span = torsoSpan(mask, w, h, y, cx, bodyHalf);
      const width = span.right - span.left;
      if (!best || width < best.width) best = { ...span, width };
    }
    return best;
  }

  function widest(mask, w, h, y0, y1, cx, bodyHalf) {
    let best = null;
    const start = Math.round(Math.min(y0, y1)), end = Math.round(Math.max(y0, y1));
    for (let y = start; y <= end; y++) {
      const span = torsoSpan(mask, w, h, y, cx, bodyHalf);
      const width = span.right - span.left;
      if (!best || width > best.width) best = { ...span, width };
    }
    return best;
  }

  function lm(landmarks, i, w, h) {
    const p = landmarks[i];
    return { x: p.x * w, y: p.y * h, v: p.visibility == null ? 1 : p.visibility };
  }

  function pickArm(landmarks, w, h, view) {
    const left = { shoulder: lm(landmarks, 11, w, h), elbow: lm(landmarks, 13, w, h), wrist: lm(landmarks, 15, w, h) };
    const right = { shoulder: lm(landmarks, 12, w, h), elbow: lm(landmarks, 14, w, h), wrist: lm(landmarks, 16, w, h) };
    const score = arm => arm.shoulder.v + arm.elbow.v + arm.wrist.v;
    if (view === 'side') return score(left) >= score(right) ? left : right;
    return score(left) >= score(right) ? left : right;
  }

  function defaultLandmarks(box, w, h) {
    const cx = (box.minX + box.maxX) / 2;
    const top = box.minY, bot = box.maxY, bh = Math.max(1, bot - top), bw = Math.max(1, box.maxX - box.minX);
    const pt = (x, y) => ({ x, y, v: 0.2 });
    return [
      pt(cx, top + bh * 0.06), pt(cx, top + bh * 0.05), pt(cx, top + bh * 0.05), pt(cx, top + bh * 0.05),
      pt(cx, top + bh * 0.05), pt(cx, top + bh * 0.05), pt(cx, top + bh * 0.05), pt(cx - bw * 0.08, top + bh * 0.08),
      pt(cx + bw * 0.08, top + bh * 0.08), pt(cx, top + bh * 0.1), pt(cx, top + bh * 0.1),
      pt(cx - bw * 0.22, top + bh * 0.2), pt(cx + bw * 0.22, top + bh * 0.2),
      pt(cx - bw * 0.28, top + bh * 0.36), pt(cx + bw * 0.28, top + bh * 0.36),
      pt(cx - bw * 0.3, top + bh * 0.5), pt(cx + bw * 0.3, top + bh * 0.5),
      pt(cx - bw * 0.3, top + bh * 0.52), pt(cx + bw * 0.3, top + bh * 0.52),
      pt(cx - bw * 0.3, top + bh * 0.52), pt(cx + bw * 0.3, top + bh * 0.52),
      pt(cx - bw * 0.28, top + bh * 0.5), pt(cx + bw * 0.28, top + bh * 0.5),
      pt(cx - bw * 0.12, top + bh * 0.48), pt(cx + bw * 0.12, top + bh * 0.48),
      pt(cx - bw * 0.12, top + bh * 0.7), pt(cx + bw * 0.12, top + bh * 0.7),
      pt(cx - bw * 0.1, top + bh * 0.93), pt(cx + bw * 0.1, top + bh * 0.93),
      pt(cx - bw * 0.1, bot), pt(cx + bw * 0.1, bot),
      pt(cx - bw * 0.1, bot), pt(cx + bw * 0.1, bot)
    ].map(p => ({ x: p.x / w, y: p.y / h, z: 0, visibility: p.v }));
  }

  function placeCalipers(view, canvas, landmarks, mask) {
    const w = canvas.width, h = canvas.height;
    const box = bounds(mask, w, h);
    const L = landmarks;
    const ls = lm(L, 11, w, h), rs = lm(L, 12, w, h);
    const lh = lm(L, 23, w, h), rh = lm(L, 24, w, h);
    const lk = lm(L, 25, w, h), rk = lm(L, 26, w, h);
    const arm = pickArm(L, w, h, view);
    const shoulders = mid(ls, rs);
    const hips = mid(lh, rh);
    const knees = mid(lk, rk);
    const cx = view === 'side' ? (shoulders.x + hips.x) / 2 : (box.minX + box.maxX) / 2;
    const bodyHalf = Math.max(18, (box.maxX - box.minX) * 0.48);
    const armHalf = Math.max(8, (box.maxX - box.minX) * 0.12);

    const crownY = box.minY;
    const feetY = box.maxY;
    const shoulderY = clamp(shoulders.y, crownY + 8, feetY - 8);
    const chestY = lerp(shoulderY, hips.y, 0.28);
    const waistGuess = lerp(shoulderY, hips.y, 0.72);
    const hipY = hips.y;
    const thighY = lerp(hips.y, knees.y, 0.28);
    const bicepPt = mid(arm.shoulder, arm.elbow);
    const forearmPt = { x: lerp(arm.elbow.x, arm.wrist.x, 0.38), y: lerp(arm.elbow.y, arm.wrist.y, 0.38) };
    const wristPt = arm.wrist;

    const waist = view === 'front'
      ? (narrowest(mask, w, h, chestY + 4, hipY - 4, cx, bodyHalf) || torsoSpan(mask, w, h, waistGuess, cx, bodyHalf))
      : torsoSpan(mask, w, h, waistGuess, cx, bodyHalf);
    const hipSpan = view === 'front'
      ? (widest(mask, w, h, waist.y + 2, thighY, cx, bodyHalf) || torsoSpan(mask, w, h, hipY, cx, bodyHalf))
      : torsoSpan(mask, w, h, hipY, cx, bodyHalf);

    const shoulderSpan = view === 'front'
      ? { left: Math.min(ls.x, rs.x), right: Math.max(ls.x, rs.x), y: shoulderY }
      : torsoSpan(mask, w, h, shoulderY, cx, bodyHalf);
    if (view === 'front') {
      const snapped = torsoSpan(mask, w, h, shoulderY, cx, bodyHalf);
      if (snapped && snapped.right - snapped.left > (shoulderSpan.right - shoulderSpan.left) * 0.7) {
        shoulderSpan.left = Math.min(shoulderSpan.left, snapped.left + 2);
        shoulderSpan.right = Math.max(shoulderSpan.right, snapped.right - 2);
      }
    }

    const armPts = [11, 12, 13, 14, 15, 16].map(i => lm(L, i, w, h));
    const leftArm = armPts.filter(p => p.x < cx);
    const rightArm = armPts.filter(p => p.x > cx);
    const armInnerL = leftArm.length ? Math.max(...leftArm.map(p => p.x)) - 2 : cx - bodyHalf;
    const armInnerR = rightArm.length ? Math.min(...rightArm.map(p => p.x)) + 2 : cx + bodyHalf;
    const chest = view === 'front'
      ? inwardEdges(mask, w, h, chestY, cx, armInnerL, armInnerR)
      : torsoSpan(mask, w, h, chestY, cx, bodyHalf);
    if (view === 'front') {
      let bestWaist = null;
      for (let y = Math.round(chestY + 4); y <= Math.round(hipY - 4); y++) {
        const span = inwardEdges(mask, w, h, y, cx, armInnerL, armInnerR);
        const width = span.right - span.left;
        if (width > 8 && (!bestWaist || width < bestWaist.width)) bestWaist = { ...span, width };
      }
      const waistInner = bestWaist || inwardEdges(mask, w, h, waist.y || waistGuess, cx, armInnerL, armInnerR);
      if (waistInner.right - waistInner.left > 8) {
        waist.left = waistInner.left; waist.right = waistInner.right; waist.y = waistInner.y;
      }
      const hipInner = inwardEdges(mask, w, h, hipSpan.y || hipY, cx, Math.min(armInnerL, lh.x - 18), Math.max(armInnerR, rh.x + 18));
      if (hipInner.right - hipInner.left > 8) {
        hipSpan.left = hipInner.left; hipSpan.right = hipInner.right;
      }
    }
    const thigh = view === 'front'
      ? localSpan(mask, w, h, thighY, (lh.x + lk.x) / 2, armHalf * 1.6)
      : torsoSpan(mask, w, h, thighY, cx, bodyHalf);
    const bicep = localSpan(mask, w, h, bicepPt.y, bicepPt.x, armHalf);
    const forearm = localSpan(mask, w, h, forearmPt.y, forearmPt.x, armHalf * 0.9);
    const wrist = localSpan(mask, w, h, wristPt.y, wristPt.x, armHalf * 0.75);

    const pair = (span, y) => ({
      y: span && span.y != null ? span.y : y,
      left: span ? span.left : cx - 10,
      right: span ? span.right : cx + 10
    });

    return {
      crown: { x: cx, y: crownY },
      feet: { x: cx, y: feetY },
      shoulder: pair(shoulderSpan, shoulderY),
      chest: pair(chest, chestY),
      waist: pair(waist, waist.y || waistGuess),
      hips: pair(hipSpan, hipSpan.y || hipY),
      thigh: pair(thigh, thighY),
      bicep: pair(bicep, bicepPt.y),
      forearm: pair(forearm, forearmPt.y),
      wrist: pair(wrist, wristPt.y)
    };
  }

  function widthPx(cal) { return Math.max(1, Math.abs(cal.right - cal.left)); }

  function viewScale(view) {
    const dy = Math.max(1, view.calipers.feet.y - view.calipers.crown.y);
    return state.heightCm / dy;
  }

  function computeMeasures() {
    const front = state.views.front, side = state.views.side;
    if (!front || !side || !front.calipers || !side.calipers) {
      state.measures = null;
      return null;
    }
    const fs = viewScale(front), ss = viewScale(side);
    const measures = {};
    const map = {
      shoulders: 'shoulder', chest: 'chest', waist: 'waist', hips: 'hips',
      bicep: 'bicep', forearm: 'forearm', wrist: 'wrist', thigh: 'thigh'
    };
    for (const [key, level] of Object.entries(map)) {
      const widthCm = widthPx(front.calipers[level]) * fs;
      const depthCm = widthPx(side.calipers[level]) * ss;
      const previous = state.measures && state.measures[key];
      measures[key] = previous && previous.manual ? previous : {
        widthCm, depthCm,
        circCm: ellipseCircumference(widthCm, depthCm)
      };
    }
    measures.bodyFat = rfmBodyFat(state.heightCm, measures.waist.circCm, state.sex);
    measures.heightCm = state.heightCm;
    state.measures = measures;
    return measures;
  }

  function makeCutout(canvas, mask) {
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const img = ctx.getImageData(0, 0, out.width, out.height);
    for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
      if (!mask[i]) img.data[p + 3] = 0;
    }
    ctx.putImageData(img, 0, 0);
    return out.toDataURL('image/png');
  }

  async function viewFromSaved(saved, view) {
    if (!saved || !saved.photo || !saved.calipers || !saved.width || !saved.height) return null;
    const img = await loadImage(saved.photo);
    const canvas = document.createElement('canvas');
    canvas.width = saved.width;
    canvas.height = saved.height;
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const mask = saved.mask && saved.mask.length === saved.width * saved.height
      ? saved.mask
      : new Uint8Array(saved.width * saved.height);
    return {
      src: saved.src || saved.photo,
      view,
      width: saved.width,
      height: saved.height,
      canvas,
      mask,
      landmarks: null,
      calipers: saved.calipers,
      cutout: saved.cutout || saved.photo,
      photo: saved.photo
    };
  }

  async function analyzeView(src, view) {
    await ensureModels();
    const img = await loadImage(src);
    const canvas = drawToCanvas(img, 960);
    const w = canvas.width, h = canvas.height;
    let landmarks = null;
    try {
      const pose = poseLandmarker.detect(canvas);
      if (pose.landmarks && pose.landmarks[0]) landmarks = pose.landmarks[0];
    } catch (_) {}
    let mask;
    try {
      const result = imageSegmenter.segment(canvas);
      mask = maskFromResult(result, w, h);
    } catch (_) {
      mask = fallbackMask(canvas);
    }
    const box = bounds(mask, w, h);
    if (box.count < w * h * 0.02) mask = fallbackMask(canvas);
    if (!landmarks) landmarks = defaultLandmarks(bounds(mask, w, h), w, h);
    const calipers = placeCalipers(view, canvas, landmarks, mask);
    return {
      src, view, width: w, height: h, canvas, mask, landmarks, calipers,
      cutout: makeCutout(canvas, mask),
      photo: canvas.toDataURL('image/jpeg', 0.9)
    };
  }

  async function analyzePair(frontSrc, sideSrc) {
    state.status = 'scanning';
    state.error = '';
    try {
      const front = await analyzeView(frontSrc, 'front');
      const side = await analyzeView(sideSrc, 'side');
      state.views.front = front;
      state.views.side = side;
      computeMeasures();
      state.status = 'ready';
      return state;
    } catch (err) {
      state.status = 'error';
      state.error = err && err.message ? err.message : 'Scan failed.';
      throw err;
    }
  }

  function setCircumference(key, cm) {
    if (!state.measures || !state.measures[key]) return;
    const value = clamp(+cm || 0, 8, 250);
    const current = state.measures[key];
    const ratio = current.circCm ? value / current.circCm : 1;
    current.circCm = value;
    current.widthCm = Math.max(1, (current.widthCm || value / Math.PI) * ratio);
    current.depthCm = Math.max(1, (current.depthCm || value / Math.PI) * ratio);
    current.manual = true;
    state.measures.bodyFat = rfmBodyFat(state.heightCm, state.measures.waist.circCm, state.sex);
    state.measures.heightCm = state.heightCm;
  }

  function setCaliper(viewName, id, patch) {
    const view = state.views[viewName];
    if (!view) return;
    const cal = view.calipers[id];
    if (!cal) return;
    Object.assign(cal, patch);
    const key = id === 'shoulder' ? 'shoulders' : id;
    if (state.measures && state.measures[key]) state.measures[key].manual = false;
    if (id === 'crown' || id === 'feet') {
      cal.y = clamp(cal.y, 0, view.height - 1);
      cal.x = clamp(cal.x, 0, view.width - 1);
    } else {
      cal.y = clamp(cal.y, 0, view.height - 1);
      cal.left = clamp(cal.left, 0, view.width - 1);
      cal.right = clamp(cal.right, 0, view.width - 1);
      if (cal.right < cal.left) [cal.left, cal.right] = [cal.right, cal.left];
    }
    computeMeasures();
  }

  function formatCm(n) { return (Math.round(n * 10) / 10).toFixed(1); }

  function measureList() {
    const m = state.measures;
    if (!m) return [];
    return [
      ['Chest', m.chest.circCm],
      ['Waist', m.waist.circCm],
      ['Hips', m.hips.circCm],
      ['Shoulders', m.shoulders.circCm],
      ['Bicep', m.bicep.circCm],
      ['Forearm', m.forearm.circCm],
      ['Wrist', m.wrist.circCm],
      ['Thigh', m.thigh.circCm]
    ];
  }

  global.VFScan = {
    state, LEVELS, MEASURE_LABELS,
    ensureModels, analyzePair, computeMeasures, setCaliper,
    measureList, formatCm, ellipseCircumference, rfmBodyFat, setCircumference,
    setHeight(cm) { state.heightCm = clamp(+cm || 168, 90, 230); computeMeasures(); },
    setSex(sex) { state.sex = sex === 'male' ? 'male' : 'female'; computeMeasures(); },
    setOverlay(on) { state.overlay = !!on; },
    setCutout(on) { state.cutout = !!on; },
    reset() {
      state.views.front = state.views.side = null;
      state.measures = null;
      state.status = 'idle';
      state.error = '';
    },
    async restoreSaved(saved) {
      if (!saved || !saved.front || !saved.side) return false;
      const front = await viewFromSaved(saved.front, 'front');
      const side = await viewFromSaved(saved.side, 'side');
      if (!front || !side) return false;
      state.heightCm = clamp(+saved.heightCm || state.heightCm, 90, 230);
      state.sex = saved.sex === 'male' ? 'male' : 'female';
      state.overlay = saved.overlay !== false;
      state.cutout = !!saved.cutout;
      state.views.front = front;
      state.views.side = side;
      state.measures = saved.measures || null;
      if (!state.measures) computeMeasures();
      state.status = state.measures ? 'ready' : 'idle';
      state.error = '';
      return state.status === 'ready';
    }
  };
})(window);
