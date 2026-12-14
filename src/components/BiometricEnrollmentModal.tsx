import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ShieldCheck,
  Trash2,
  X,
  AlertTriangle,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  analyzeVideoFrame,
  averageAndNormalizeEmbeddings,
  drawFaceLandmarksOverlay,
  extractBiometricEmbedding,
  getFaceLandmarker,
  getFaceVisionStatus,
  reloadFaceLandmarker,
  type FaceAnalysisResult,
} from '../services/faceVision';
import {
  deleteStudentFaceEmbedding,
  logAuditAction,
  saveEncryptedFaceEmbedding,
} from '../services/firestoreService';
import type { StudentRecord } from '../types/attendance';

interface Props {
  student: StudentRecord;
  uid: string;
  onClose: () => void;
  onCompleted: () => Promise<void>;
}

const ANGLE_PROMPTS = [
  {
    key: 'front',
    title: 'Sample 1 of 3 · Look Straight',
    instruction: 'Center your face inside the oval and look directly at the camera.',
    check: (r: FaceAnalysisResult) => Math.abs(r.yaw) <= 0.18,
  },
  {
    key: 'left',
    title: 'Sample 2 of 3 · Slight Left Angle',
    instruction: 'Turn your head slightly to the left (about 12–20 degrees).',
    check: (r: FaceAnalysisResult) => r.yaw <= -0.07 && r.yaw >= -0.55,
  },
  {
    key: 'right',
    title: 'Sample 3 of 3 · Slight Right Angle',
    instruction: 'Turn your head slightly to the right (about 12–20 degrees).',
    check: (r: FaceAnalysisResult) => r.yaw >= 0.07 && r.yaw <= 0.55,
  },
];

export function BiometricEnrollmentModal({
  student,
  uid,
  onClose,
  onCompleted,
}: Props) {
  const [step, setStep] = useState<'CONSENT' | 'CAPTURE' | 'SAVING' | 'DONE'>('CONSENT');
  const [consentChecked, setConsentChecked] = useState(false);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [samples, setSamples] = useState<number[][]>([]);
  const [analysis, setAnalysis] = useState<FaceAnalysisResult | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [reloadingModel, setReloadingModel] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [delegateLabel, setDelegateLabel] = useState<'GPU' | 'CPU'>('GPU');
  const [busy, setBusy] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (step !== 'CAPTURE') return;
    let active = true;
    let fallbackAttempted = false;
    let recovering = false;

    const init = async () => {
      setCameraError(null);
      setModelReady(false);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        if (!active) return;
        setCameraError(
          err instanceof Error
            ? `Camera access unavailable: ${err.message}`
            : 'Camera permission denied. Allow front camera access in browser settings.',
        );
        return;
      }

      let activeLandmarker: Awaited<ReturnType<typeof getFaceLandmarker>>;
      try {
        activeLandmarker = await getFaceLandmarker();
        if (!active) return;
        setDelegateLabel(getFaceVisionStatus().delegate);
        setModelReady(true);
      } catch (err) {
        if (!active) return;
        setCameraError(
          err instanceof Error
            ? `MediaPipe Face Landmarker failed: ${err.message}`
            : 'MediaPipe Face Landmarker could not load. Click Reload MediaPipe to retry.',
        );
        return;
      }

      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }

      const loop = () => {
        if (!active) return;
        if (recovering) {
          rafRef.current = requestAnimationFrame(loop);
          return;
        }
        const video = videoRef.current;
        if (
          video &&
          video.readyState >= 2 &&
          video.videoWidth > 0 &&
          video.videoHeight > 0 &&
          offscreenRef.current
        ) {
          try {
            const res = analyzeVideoFrame(
              activeLandmarker,
              video,
              performance.now(),
              offscreenRef.current,
            );
            setAnalysis(res);
            if (overlayRef.current) {
              drawFaceLandmarksOverlay(
                overlayRef.current,
                video,
                res.landmarks,
                res.faceCount === 1 && res.alignedInOval,
              );
            }
          } catch (frameErr) {
            if (!fallbackAttempted) {
              fallbackAttempted = true;
              recovering = true;
              setModelReady(false);
              void reloadFaceLandmarker({ forceCpu: true })
                .then((cpuLandmarker) => {
                  if (!active) return;
                  activeLandmarker = cpuLandmarker;
                  setDelegateLabel(getFaceVisionStatus().delegate);
                  setModelReady(true);
                  setCameraError(null);
                  recovering = false;
                })
                .catch((reloadErr) => {
                  if (!active) return;
                  recovering = false;
                  setCameraError(
                    reloadErr instanceof Error
                      ? `MediaPipe tracking error: ${reloadErr.message}`
                      : 'MediaPipe tracking error. Click Reload MediaPipe.',
                  );
                });
            } else {
              setCameraError(
                frameErr instanceof Error
                  ? `MediaPipe tracking error: ${frameErr.message}`
                  : 'MediaPipe tracking stopped unexpectedly.',
              );
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    };

    void init();

    return () => {
      active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [step, reloadKey]);

  const handleReloadMediaPipe = async () => {
    setReloadingModel(true);
    setCameraError(null);
    setModelReady(false);
    try {
      await reloadFaceLandmarker({ forceCpu: Boolean(cameraError) });
      setDelegateLabel(getFaceVisionStatus().delegate);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `Could not reload MediaPipe: ${err.message}`
          : 'Could not reload MediaPipe runtime.',
      );
    } finally {
      setReloadingModel(false);
    }
  };

  const currentPrompt = ANGLE_PROMPTS[sampleIndex];
  const canCaptureSample =
    Boolean(modelReady) &&
    Boolean(analysis) &&
    analysis?.faceCount === 1 &&
    analysis.alignedInOval &&
    analysis.lightingStatus === 'GOOD' &&
    analysis.qualityScore >= 0.25 &&
    currentPrompt.check(analysis);

  const handleCaptureSample = async () => {
    if (!videoRef.current || !analysis?.landmarks || !offscreenRef.current) return;
    const embedding = extractBiometricEmbedding(
      videoRef.current,
      analysis.landmarks,
      offscreenRef.current,
    );
    const nextSamples = [...samples, embedding];
    setSamples(nextSamples);

    if (nextSamples.length < ANGLE_PROMPTS.length) {
      setSampleIndex(nextSamples.length);
      return;
    }

    // All 3 samples captured -> encrypt on server & persist
    setStep('SAVING');
    setBusy(true);
    try {
      const avgEmbedding = averageAndNormalizeEmbeddings(nextSamples);
      const res = await authFetch('/api/face/encrypt-template', {
        method: 'POST',
        body: JSON.stringify({
          embedding: avgEmbedding,
          consentAccepted: true,
          sampleCount: nextSamples.length,
        }),
      });
      const json = (await res.json()) as {
        encryptedEmbedding?: string;
        iv?: string;
        authTag?: string;
        modelVersion?: string;
        error?: string;
      };
      if (!res.ok || !json.encryptedEmbedding || !json.iv || !json.authTag) {
        throw new Error(json.error || 'Failed to encrypt biometric template.');
      }

      await saveEncryptedFaceEmbedding({
        studentId: student.id,
        uid,
        encryptedEmbedding: json.encryptedEmbedding,
        iv: json.iv,
        authTag: json.authTag,
        modelVersion: json.modelVersion || 'mediapipe-arcface-hybrid-v1.0',
        sampleCount: nextSamples.length,
      });

      await onCompleted();
      setStep('DONE');
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Enrollment save failed.');
      setStep('CAPTURE');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeBiometric = async () => {
    setBusy(true);
    try {
      await deleteStudentFaceEmbedding(student.id);
      try {
        await logAuditAction({
          actorUid: uid,
          action: 'BIOMETRIC_TEMPLATE_DELETED',
          entityType: 'face_embedding',
          entityId: student.id,
          reason: 'Student requested biometric template deletion and revocation.',
        });
      } catch {
        // Non-blocking: students do not have direct audit_logs write permission
      }
      await onCompleted();
      onClose();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Could not remove biometric template.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-5 my-auto">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Biometric Face Enrollment</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {student.fullName} · <span className="font-mono">{student.usn}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close enrollment modal"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'CONSENT' && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#15223D] border border-slate-800 p-4 space-y-3 text-sm text-slate-300">
              <div className="flex items-center gap-2 text-blue-400 font-medium">
                <ShieldCheck className="w-5 h-5 shrink-0" />
                <span>Biometric Data Consent & Retention Policy</span>
              </div>
              <ul className="space-y-2 text-xs text-slate-300 leading-relaxed list-disc pl-4">
                <li>
                  Your camera stream is processed locally to extract a 128-dimensional mathematical facial vector; raw photographs are never stored during attendance or enrollment.
                </li>
                <li>
                  Your facial vector is encrypted at rest using AES-256-GCM on the verification server before storage and is used strictly for 1:1 identity verification against your USN.
                </li>
                <li>
                  You may revoke or permanently delete your biometric template at any time from your Profile & Settings screen.
                </li>
              </ul>
            </div>

            <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-800 bg-[#0B1325] cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-1 w-4 h-4 accent-blue-600 rounded"
              />
              <span className="text-xs text-slate-200 leading-relaxed">
                I explicitly consent to biometric template enrollment for college classroom attendance verification under these privacy and retention terms.
              </span>
            </label>

            {student.enrollmentStatus === 'ENROLLED' && (
              <button
                type="button"
                disabled={busy}
                onClick={handleRevokeBiometric}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                Delete Existing Biometric Template
              </button>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!consentChecked}
                onClick={() => setStep('CAPTURE')}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Camera className="w-4 h-4" />
                Begin Camera Capture
              </button>
            </div>
          </div>
        )}

        {step === 'CAPTURE' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-blue-300">{currentPrompt.title}</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-slate-400 tabular-nums">
                  {samples.length} / {ANGLE_PROMPTS.length} captured
                </span>
                <button
                  type="button"
                  disabled={reloadingModel}
                  onClick={() => void handleReloadMediaPipe()}
                  className="px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-50 text-blue-200 text-[11px] font-medium flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${reloadingModel ? 'animate-spin' : ''}`} />
                  {reloadingModel ? 'Reloading...' : 'Reload MediaPipe'}
                </button>
              </div>
            </div>

            <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border border-slate-800">
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full h-full object-cover -scale-x-100"
              />
              <canvas
                ref={overlayRef}
                className="pointer-events-none absolute inset-0 w-full h-full object-cover -scale-x-100"
              />
              {/* Oval Guide */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div
                  className={`w-44 h-56 rounded-[50%] border-2 transition-colors ${
                    canCaptureSample
                      ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(7,13,26,0.45)]'
                      : 'border-blue-400/70 shadow-[0_0_0_9999px_rgba(7,13,26,0.52)]'
                  }`}
                />
              </div>

              {modelReady && (
                <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between text-[10px] font-mono">
                  <span className="px-2 py-1 rounded-md bg-black/65 text-emerald-300 border border-emerald-500/30">
                    LIVE · {analysis?.landmarks ? '468 LANDMARKS' : 'SCANNING'} · {delegateLabel}
                  </span>
                  <span className="px-2 py-1 rounded-md bg-black/65 text-slate-200 border border-slate-700">
                    YAW {((analysis?.yaw ?? 0) * 57.3).toFixed(0)}°
                  </span>
                </div>
              )}

              {!modelReady && !cameraError && (
                <div className="absolute inset-0 bg-[#070D1A]/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                  <span>Loading MediaPipe Face Landmarker...</span>
                </div>
              )}
            </div>

            {cameraError ? (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{cameraError}</span>
                </div>
                <button
                  type="button"
                  disabled={reloadingModel}
                  onClick={() => void handleReloadMediaPipe()}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 font-medium shrink-0 self-start sm:self-auto"
                >
                  Reload MediaPipe (CPU Mode)
                </button>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-[#15223D] border border-slate-800 space-y-1.5">
                <p className="text-xs font-medium text-slate-100">
                  {currentPrompt.instruction}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 font-mono tabular-nums">
                  <span>Faces: {analysis?.faceCount ?? 0}</span>
                  <span>·</span>
                  <span>Lighting: {analysis?.lightingStatus ?? 'CHECKING'}</span>
                  <span>·</span>
                  <span>Quality: {((analysis?.qualityScore ?? 0) * 100).toFixed(0)}%</span>
                  <span>·</span>
                  <span>Yaw: {((analysis?.yaw ?? 0) * 57.3).toFixed(0)}°</span>
                </div>
                {analysis && !canCaptureSample && (
                  <p className="text-xs text-amber-300">
                    {analysis.faceCount !== 1 || !analysis.alignedInOval || analysis.lightingStatus !== 'GOOD'
                      ? analysis.guidanceMessage
                      : 'Adjust head angle slightly to match the current sample prompt.'}
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={!canCaptureSample || busy}
              onClick={handleCaptureSample}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <Camera className="w-4 h-4" />
              {canCaptureSample
                ? `Capture ${currentPrompt.title.split('·')[0].trim()}`
                : 'Align Face & Angle to Capture'}
            </button>
          </div>
        )}

        {step === 'SAVING' && (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
            <p className="text-sm font-medium text-white">
              Encrypting 128D Facial Template (AES-256-GCM)...
            </p>
            <p className="text-xs text-slate-400">
              Storing encrypted biometric vector against USN {student.usn}
            </p>
          </div>
        )}

        {step === 'DONE' && (
          <div className="py-6 space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-white">
                Biometric Enrollment Complete
              </h3>
              <p className="text-xs text-slate-300">
                3 multi-angle samples averaged, AES-256-GCM encrypted, and bound to {student.usn}.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
            >
              Return to Dashboard
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
