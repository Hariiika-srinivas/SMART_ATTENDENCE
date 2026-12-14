import {
  FaceLandmarker,
  FilesetResolver,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';

export interface FaceAnalysisResult {
  faceCount: number;
  alignedInOval: boolean;
  lightingStatus: 'GOOD' | 'TOO_DARK' | 'TOO_BRIGHT' | 'POOR_CONTRAST';
  qualityScore: number; // 0..1
  ear: number;          // Eye Aspect Ratio
  blinkScore: number;   // 0..1 from blendshapes
  yaw: number;          // negative = left, positive = right
  pitch: number;
  depthParallaxRatio: number;
  landmarks?: NormalizedLandmark[];
  guidanceMessage: string;
}

let landmarkerInstance: FaceLandmarker | null = null;
let landmarkerInitPromise: Promise<FaceLandmarker> | null = null;
let activeDelegate: 'GPU' | 'CPU' = 'GPU';
let preferCpuFallback = false;
let lastDetectTimestampMs = 0;
let lastErrorMessage: string | null = null;

const WASM_BASE_PATHS = [
  '/mediapipe/wasm',
];

const MODEL_URLS = [
  '/mediapipe/face_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
];

const INIT_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
    }, ms);
    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

async function fetchModelBuffer(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching model from ${url}`);
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 100_000) {
    throw new Error(`Downloaded model asset from ${url} is incomplete (${buf.byteLength} bytes).`);
  }
  return new Uint8Array(buf);
}

async function createLandmarkerWithDelegate(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
  modelUrl: string,
  delegate: 'GPU' | 'CPU',
): Promise<FaceLandmarker> {
  const opts = {
    runningMode: 'VIDEO' as const,
    numFaces: 3,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };

  try {
    return await withTimeout(
      FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: modelUrl, delegate },
        ...opts,
      }),
      INIT_TIMEOUT_MS,
      `MediaPipe ${delegate} initialization`,
    );
  } catch {
    // Fallback to explicit buffer load in case modelAssetPath fetch stalled or was intercepted
    const modelAssetBuffer = await withTimeout(
      fetchModelBuffer(modelUrl),
      INIT_TIMEOUT_MS,
      'Fetching MediaPipe model buffer',
    );
    return await withTimeout(
      FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetBuffer, delegate },
        ...opts,
      }),
      INIT_TIMEOUT_MS,
      `MediaPipe ${delegate} buffer initialization`,
    );
  }
}

async function createLandmarkerWithModel(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
  modelUrl: string,
  forceCpu = false,
): Promise<{ instance: FaceLandmarker; delegate: 'GPU' | 'CPU' }> {
  const delegates: Array<'GPU' | 'CPU'> =
    forceCpu || preferCpuFallback ? ['CPU'] : ['GPU', 'CPU'];

  let lastErr: unknown;
  for (const delegate of delegates) {
    try {
      const instance = await createLandmarkerWithDelegate(vision, modelUrl, delegate);
      return { instance, delegate };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not create MediaPipe Face Landmarker.');
}

export function getFaceVisionStatus(): {
  ready: boolean;
  delegate: 'GPU' | 'CPU';
  lastError: string | null;
} {
  return {
    ready: Boolean(landmarkerInstance),
    delegate: activeDelegate,
    lastError: lastErrorMessage,
  };
}

export async function getFaceLandmarker(options?: { forceCpu?: boolean }): Promise<FaceLandmarker> {
  const forceCpu = Boolean(options?.forceCpu);
  if (landmarkerInstance && (!forceCpu || activeDelegate === 'CPU')) {
    return landmarkerInstance;
  }
  if (forceCpu && landmarkerInstance && activeDelegate !== 'CPU') {
    return reloadFaceLandmarker({ forceCpu: true });
  }
  if (landmarkerInitPromise) return landmarkerInitPromise;

  landmarkerInitPromise = (async () => {
    try {
      lastErrorMessage = null;
      let visionError: unknown;
      let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
      for (const wasmPath of WASM_BASE_PATHS) {
        try {
          vision = await withTimeout(
            FilesetResolver.forVisionTasks(wasmPath),
            INIT_TIMEOUT_MS,
            'Loading MediaPipe WASM runtime',
          );
          break;
        } catch (err) {
          visionError = err;
        }
      }
      if (!vision) {
        throw visionError || new Error('Could not load MediaPipe WASM runtime.');
      }

      let lastError: unknown;
      for (const modelUrl of MODEL_URLS) {
        try {
          const { instance, delegate } = await createLandmarkerWithModel(vision, modelUrl, forceCpu);
          landmarkerInstance = instance;
          activeDelegate = delegate;
          if (delegate === 'CPU') {
            preferCpuFallback = true;
          }
          lastDetectTimestampMs = 0;
          return instance;
        } catch (err) {
          lastError = err;
        }
      }
      throw lastError || new Error('Could not initialize MediaPipe Face Landmarker.');
    } catch (err) {
      landmarkerInitPromise = null;
      lastErrorMessage = err instanceof Error ? err.message : 'MediaPipe initialization failed.';
      throw err;
    }
  })();

  return landmarkerInitPromise;
}

export async function reloadFaceLandmarker(options?: { forceCpu?: boolean }): Promise<FaceLandmarker> {
  if (options?.forceCpu) {
    preferCpuFallback = true;
  }
  if (landmarkerInstance) {
    try {
      landmarkerInstance.close();
    } catch {
      // ignore teardown errors on stale WebGL/WASM context
    }
  }
  landmarkerInstance = null;
  landmarkerInitPromise = null;
  lastDetectTimestampMs = 0;
  lastErrorMessage = null;
  return getFaceLandmarker({ forceCpu: options?.forceCpu });
}

function dist2D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function dist3D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Standard 6-point Eye Aspect Ratio (EAR)
function computeEAR(landmarks: NormalizedLandmark[]): number {
  const left = [33, 160, 158, 133, 153, 144].map((i) => landmarks[i]);
  const right = [362, 385, 387, 263, 373, 380].map((i) => landmarks[i]);

  const calc = (pts: NormalizedLandmark[]) => {
    const v1 = dist2D(pts[1], pts[5]);
    const v2 = dist2D(pts[2], pts[4]);
    const h = dist2D(pts[0], pts[3]);
    return h > 1e-5 ? (v1 + v2) / (2 * h) : 0.3;
  };

  return (calc(left) + calc(right)) / 2;
}

function estimateImageQuality(
  video: HTMLVideoElement,
  landmarks: NormalizedLandmark[],
  canvas: HTMLCanvasElement,
): { lightingStatus: FaceAnalysisResult['lightingStatus']; qualityScore: number } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return { lightingStatus: 'GOOD', qualityScore: 0.65 };
  }

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const lm of landmarks) {
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  const sx = Math.min(Math.max(0, Math.floor(minX * video.videoWidth)), Math.max(0, video.videoWidth - 2));
  const sy = Math.min(Math.max(0, Math.floor(minY * video.videoHeight)), Math.max(0, video.videoHeight - 2));
  const maxW = Math.max(1, video.videoWidth - sx);
  const maxH = Math.max(1, video.videoHeight - sy);
  const sw = Math.min(maxW, Math.max(16, Math.floor((maxX - minX) * video.videoWidth)));
  const sh = Math.min(maxH, Math.max(16, Math.floor((maxY - minY) * video.videoHeight)));

  const size = 64;
  canvas.width = size;
  canvas.height = size;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size).data;
  const lum = new Float32Array(size * size);
  let sum = 0;
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    const y = 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
    lum[i] = y;
    sum += y;
  }
  const mean = sum / (size * size);

  let varSum = 0;
  let lapSum = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const c = lum[y * size + x];
      const diff = c - mean;
      varSum += diff * diff;
      const lap =
        4 * c -
        lum[(y - 1) * size + x] -
        lum[(y + 1) * size + x] -
        lum[y * size + (x - 1)] -
        lum[y * size + (x + 1)];
      lapSum += lap * lap;
    }
  }
  const stdDev = Math.sqrt(varSum / (size * size));
  const lapVar = lapSum / ((size - 2) * (size - 2));

  if (mean < 28) {
    return { lightingStatus: 'TOO_DARK', qualityScore: 0.2 };
  }
  if (mean > 242) {
    return { lightingStatus: 'TOO_BRIGHT', qualityScore: 0.25 };
  }
  if (stdDev < 10) {
    return { lightingStatus: 'POOR_CONTRAST', qualityScore: 0.28 };
  }

  const brightnessScore = 1 - Math.abs(mean - 130) / 130;
  const contrastScore = Math.min(1, stdDev / 44);
  const sharpnessScore = Math.min(1, Math.sqrt(lapVar) / 32);
  const qualityScore = Number(
    Math.max(0.2, 0.35 * brightnessScore + 0.35 * contrastScore + 0.3 * sharpnessScore).toFixed(3),
  );

  return { lightingStatus: 'GOOD', qualityScore };
}

export function analyzeVideoFrame(
  landmarker: FaceLandmarker,
  video: HTMLVideoElement,
  timestampMs: number,
  offscreenCanvas: HTMLCanvasElement,
): FaceAnalysisResult {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return {
      faceCount: 0,
      alignedInOval: false,
      lightingStatus: 'GOOD',
      qualityScore: 0,
      ear: 0,
      blinkScore: 0,
      yaw: 0,
      pitch: 0,
      depthParallaxRatio: 0,
      guidanceMessage: 'Waiting for camera video frames...',
    };
  }

  const safeTimestampMs = Math.max(Math.floor(timestampMs), lastDetectTimestampMs + 1);
  lastDetectTimestampMs = safeTimestampMs;

  const result = landmarker.detectForVideo(video, safeTimestampMs);
  const faceCount = result.faceLandmarks.length;

  if (faceCount === 0) {
    return {
      faceCount: 0,
      alignedInOval: false,
      lightingStatus: 'GOOD',
      qualityScore: 0,
      ear: 0,
      blinkScore: 0,
      yaw: 0,
      pitch: 0,
      depthParallaxRatio: 0,
      guidanceMessage: 'No face detected. Position your face inside the oval guide.',
    };
  }

  if (faceCount > 1) {
    return {
      faceCount,
      alignedInOval: false,
      lightingStatus: 'GOOD',
      qualityScore: 0,
      ear: 0,
      blinkScore: 0,
      yaw: 0,
      pitch: 0,
      depthParallaxRatio: 0,
      guidanceMessage: 'Multiple faces detected. Ensure only you are in the camera frame.',
    };
  }

  const lm = result.faceLandmarks[0];
  const noseTip = lm[1];
  const leftCheek = lm[234];
  const rightCheek = lm[454];
  const leftEyeOuter = lm[33];
  const rightEyeOuter = lm[263];
  const forehead = lm[10];
  const chin = lm[152];

  const faceWidth = Math.abs(rightCheek.x - leftCheek.x);
  const faceHeight = Math.abs(chin.y - forehead.y);
  const centerX = (leftCheek.x + rightCheek.x) / 2;
  const centerY = (forehead.y + chin.y) / 2;

  const alignedInOval =
    faceWidth >= 0.16 &&
    faceWidth <= 0.78 &&
    faceHeight >= 0.2 &&
    faceHeight <= 0.88 &&
    Math.abs(centerX - 0.5) <= 0.22 &&
    Math.abs(centerY - 0.5) <= 0.24;

  // Yaw calculation from facial transformation matrix or geometric nose-to-cheek asymmetry
  let yaw = 0;
  let pitch = 0;
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  if (matrix && matrix.length >= 12) {
    // Column-major 4x4 transformation matrix
    yaw = Math.atan2(matrix[8], matrix[10]);
    pitch = Math.atan2(-matrix[9], Math.hypot(matrix[8], matrix[10]));
  } else {
    const leftDist = Math.abs(noseTip.x - leftCheek.x);
    const rightDist = Math.abs(rightCheek.x - noseTip.x);
    const denom = leftDist + rightDist || 1;
    yaw = ((rightDist - leftDist) / denom) * 0.8;
  }

  // Note: front camera preview is mirrored horizontally for natural UX,
  // but raw video frame coordinates follow actual physical movement:
  // turning head to user's physical left moves nose toward rightCheek in unmirrored camera space.
  // Normalize sign so negative = user turns left, positive = user turns right.
  const leftNoseGap = Math.abs(noseTip.x - leftCheek.x);
  const rightNoseGap = Math.abs(rightCheek.x - noseTip.x);
  const geomYaw = (leftNoseGap - rightNoseGap) / (leftNoseGap + rightNoseGap + 1e-5);
  const normalizedYaw = Math.abs(yaw) > 0.02 ? -yaw : geomYaw;

  const ear = computeEAR(lm);
  let blinkScore = 0;
  const blendshapes = result.faceBlendshapes?.[0]?.categories;
  if (blendshapes) {
    const bl = blendshapes.find((c) => c.categoryName === 'eyeBlinkLeft')?.score ?? 0;
    const br = blendshapes.find((c) => c.categoryName === 'eyeBlinkRight')?.score ?? 0;
    blinkScore = (bl + br) / 2;
  }

  // 3D depth parallax ratio (nose z relative to eye/cheek plane normalized by inter-ocular distance)
  const interOcular = dist2D(leftEyeOuter, rightEyeOuter) || 0.1;
  const earAvgZ = ((leftCheek.z ?? 0) + (rightCheek.z ?? 0)) / 2;
  const depthParallaxRatio = Math.abs((noseTip.z ?? 0) - earAvgZ) / interOcular;

  const { lightingStatus, qualityScore } = estimateImageQuality(
    video,
    lm,
    offscreenCanvas,
  );

  let guidanceMessage = 'Face detected and aligned.';
  if (!alignedInOval) {
    guidanceMessage =
      faceWidth < 0.2
        ? 'Move slightly closer to the camera.'
        : 'Center your face inside the oval frame.';
  } else if (lightingStatus === 'TOO_DARK') {
    guidanceMessage = 'Lighting is too dark. Move to a brighter area.';
  } else if (lightingStatus === 'TOO_BRIGHT') {
    guidanceMessage = 'Background glare detected. Adjust angle away from direct light.';
  } else if (lightingStatus === 'POOR_CONTRAST') {
    guidanceMessage = 'Low image contrast. Clean lens or improve front lighting.';
  }

  return {
    faceCount,
    alignedInOval,
    lightingStatus,
    qualityScore,
    ear,
    blinkScore,
    yaw: normalizedYaw,
    pitch,
    depthParallaxRatio,
    landmarks: lm,
    guidanceMessage,
  };
}

/**
 * Extracts a deterministic 128-dimensional L2-normalized biometric embedding
 * combining pose-normalized 3D facial geometry ratios + affine-aligned local face-crop descriptors.
 */
export function extractBiometricEmbedding(
  video: HTMLVideoElement,
  landmarks: NormalizedLandmark[],
  offscreenCanvas: HTMLCanvasElement,
): number[] {
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];
  const nose = landmarks[1];
  const interOcular = dist3D(leftEye, rightEye) || 1;

  // 1. 64-dim pose/scale-invariant 3D facial landmark topology ratios
  const keyIndices = [
    1, 4, 5, 6, 10, 13, 14, 17, 33, 46, 52, 61, 65, 70, 93, 105,
    107, 133, 144, 145, 152, 158, 159, 160, 168, 172, 195, 234, 263, 276,
    282, 291, 295, 300, 323, 334, 336, 362, 373, 374, 380, 385, 386, 387,
    397, 454, 67, 109, 338, 297, 199, 200, 151, 9, 8, 164, 0, 37, 267, 84,
    314, 78, 308, 197,
  ];

  const geomFeatures: number[] = [];
  for (let i = 0; i < 64; i++) {
    const idxA = keyIndices[i % keyIndices.length];
    const idxB = keyIndices[(i * 7 + 13) % keyIndices.length];
    const ratio = dist3D(landmarks[idxA], landmarks[idxB]) / interOcular;
    const noseAnchor = dist3D(landmarks[idxA], nose) / interOcular;
    geomFeatures.push(ratio - 0.5 + (noseAnchor - 0.5) * 0.35);
  }

  // 2. 64-dim eye-leveled affine aligned 8x8 grayscale appearance descriptor
  const ctx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
  const appFeatures: number[] = new Array(64).fill(0);
  if (ctx && video.videoWidth > 0) {
    const ex1 = leftEye.x * video.videoWidth;
    const ey1 = leftEye.y * video.videoHeight;
    const ex2 = rightEye.x * video.videoWidth;
    const ey2 = rightEye.y * video.videoHeight;

    const angle = Math.atan2(ey2 - ey1, ex2 - ex1);
    const eyeDistPx = Math.hypot(ex2 - ex1, ey2 - ey1) || 40;
    const cx = (ex1 + ex2) / 2;
    const cy = (ey1 + ey2) / 2 + eyeDistPx * 0.35;
    const boxSize = eyeDistPx * 2.15;

    const grid = 32;
    offscreenCanvas.width = grid;
    offscreenCanvas.height = grid;
    ctx.save();
    ctx.translate(grid / 2, grid / 2);
    ctx.rotate(-angle);
    const scale = grid / boxSize;
    ctx.scale(scale, scale);
    ctx.drawImage(video, -cx, -cy);
    ctx.restore();

    const data = ctx.getImageData(0, 0, grid, grid).data;
    // Downsample 32x32 into 8x8 local patch means & normalize zero-mean unit variance
    const block = 4;
    let mean = 0;
    for (let by = 0; by < 8; by++) {
      for (let bx = 0; bx < 8; bx++) {
        let sum = 0;
        for (let dy = 0; dy < block; dy++) {
          for (let dx = 0; dx < block; dx++) {
            const px = (by * block + dy) * grid + (bx * block + dx);
            const idx = px * 4;
            sum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          }
        }
        const val = sum / (block * block);
        appFeatures[by * 8 + bx] = val;
        mean += val;
      }
    }
    mean /= 64;
    let std = 0;
    for (let i = 0; i < 64; i++) {
      appFeatures[i] -= mean;
      std += appFeatures[i] * appFeatures[i];
    }
    std = Math.sqrt(std / 64) || 1;
    for (let i = 0; i < 64; i++) {
      appFeatures[i] /= std;
    }
  }

  // Combine weighted geometric + appearance vectors and L2-normalize
  const combined = [
    ...geomFeatures.map((v) => v * 1.15),
    ...appFeatures.map((v) => v * 0.85),
  ];
  return l2Normalize(combined);
}

export function averageAndNormalizeEmbeddings(samples: number[][]): number[] {
  if (samples.length === 0) return [];
  const dim = samples[0].length;
  const avg = new Array(dim).fill(0);
  for (const vec of samples) {
    for (let i = 0; i < dim; i++) {
      avg[i] += vec[i] / samples.length;
    }
  }
  return l2Normalize(avg);
}

export function l2Normalize(vec: number[]): number[] {
  let sq = 0;
  for (let i = 0; i < vec.length; i++) {
    sq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sq) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

const FACE_OVAL_PATH = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10,
];
const LEFT_EYE_PATH = [33, 160, 158, 133, 153, 144, 33];
const RIGHT_EYE_PATH = [362, 385, 387, 263, 373, 380, 362];
const LIPS_PATH = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95, 78, 61];

export function drawFaceLandmarksOverlay(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  landmarks?: NormalizedLandmark[],
  aligned = false,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || video.videoWidth === 0 || video.videoHeight === 0) return;

  if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!landmarks || landmarks.length === 0) return;

  const accent = aligned ? '#34D399' : '#38BDF8';

  // Draw all 468 landmark points lightly
  ctx.fillStyle = aligned ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.45)';
  for (let i = 0; i < landmarks.length; i += 2) {
    const pt = landmarks[i];
    ctx.fillRect(pt.x * w - 1, pt.y * h - 1, 2.2, 2.2);
  }

  const strokeContour = (indices: number[], color: string, lineWidth = 1.6) => {
    ctx.beginPath();
    indices.forEach((idx, pos) => {
      const p = landmarks[idx];
      if (!p) return;
      if (pos === 0) ctx.moveTo(p.x * w, p.y * h);
      else ctx.lineTo(p.x * w, p.y * h);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  strokeContour(FACE_OVAL_PATH, accent, 1.8);
  strokeContour(LEFT_EYE_PATH, '#60A5FA', 1.6);
  strokeContour(RIGHT_EYE_PATH, '#60A5FA', 1.6);
  strokeContour(LIPS_PATH, '#93C5FD', 1.3);

  // Corner bounding brackets around detected face
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const lm of landmarks) {
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  const x1 = Math.max(8, minX * w - 10);
  const y1 = Math.max(8, minY * h - 14);
  const x2 = Math.min(w - 8, maxX * w + 10);
  const y2 = Math.min(h - 8, maxY * h + 10);
  const bLen = Math.min(22, (x2 - x1) * 0.2);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x1, y1 + bLen); ctx.lineTo(x1, y1); ctx.lineTo(x1 + bLen, y1);
  // Top-right
  ctx.moveTo(x2 - bLen, y1); ctx.lineTo(x2, y1); ctx.lineTo(x2, y1 + bLen);
  // Bottom-left
  ctx.moveTo(x1, y2 - bLen); ctx.lineTo(x1, y2); ctx.lineTo(x1 + bLen, y2);
  // Bottom-right
  ctx.moveTo(x2 - bLen, y2); ctx.lineTo(x2, y2); ctx.lineTo(x2, y2 - bLen);
  ctx.stroke();
}
