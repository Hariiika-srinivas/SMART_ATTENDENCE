import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ScanFace,
  Square,
} from 'lucide-react';
import {
  analyzeVideoFrame,
  drawFaceLandmarksOverlay,
  extractBiometricEmbedding,
  getFaceLandmarker,
  getFaceVisionStatus,
  reloadFaceLandmarker,
  type FaceAnalysisResult,
} from '../services/faceVision';

interface Props {
  studentUsn: string;
  enrollmentStatus: 'NOT_ENROLLED' | 'ENROLLED' | 'REVOKED';
  onOpenEnrollment: () => void;
}

export function LiveFaceCapturePreview({
  studentUsn,
  enrollmentStatus,
  onOpenEnrollment,
}: Props) {
  const [cameraActive, setCameraActive] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [reloadingModel, setReloadingModel] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [delegateLabel, setDelegateLabel] = useState<'GPU' | 'CPU'>('GPU');
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<FaceAnalysisResult | null>(null);
  const [snapshotStatus, setSnapshotStatus] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!cameraActive) return;
    let mounted = true;
    let fallbackAttempted = false;
    let recovering = false;

    const start = async () => {
      setError(null);
      setModelReady(false);
      setSnapshotStatus(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        if (!mounted) return;
        setError(
          err instanceof Error
            ? `Camera unavailable: ${err.message}`
            : 'Camera permission denied. Allow camera access in browser settings.',
        );
        setCameraActive(false);
        return;
      }

      let activeLandmarker: Awaited<ReturnType<typeof getFaceLandmarker>>;
      try {
        activeLandmarker = await getFaceLandmarker();
        if (!mounted) return;
        setDelegateLabel(getFaceVisionStatus().delegate);
        setModelReady(true);
      } catch (err) {
        if (!mounted) return;
        setError(
          err instanceof Error
            ? `MediaPipe initialization failed: ${err.message}`
            : 'MediaPipe Face Landmarker failed to load. Click Reload MediaPipe to retry.',
        );
        return;
      }

      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }

      const loop = () => {
        if (!mounted) return;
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
                  if (!mounted) return;
                  activeLandmarker = cpuLandmarker;
                  setDelegateLabel(getFaceVisionStatus().delegate);
                  setModelReady(true);
                  setError(null);
                  recovering = false;
                })
                .catch((reloadErr) => {
                  if (!mounted) return;
                  recovering = false;
                  setError(
                    reloadErr instanceof Error
                      ? `MediaPipe frame tracking failed: ${reloadErr.message}`
                      : 'MediaPipe frame tracking error. Click Reload MediaPipe.',
                  );
                });
            } else {
              setError(
                frameErr instanceof Error
                  ? `MediaPipe frame tracking error: ${frameErr.message}`
                  : 'MediaPipe frame tracking stopped unexpectedly.',
              );
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    };

    void start();

    return () => {
      mounted = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [cameraActive, reloadKey]);

  const handleReloadMediaPipe = async () => {
    setReloadingModel(true);
    setError(null);
    setModelReady(false);
    try {
      await reloadFaceLandmarker({ forceCpu: Boolean(error) });
      setDelegateLabel(getFaceVisionStatus().delegate);
      setCameraActive(true);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not reload MediaPipe: ${err.message}`
          : 'Could not reload MediaPipe runtime.',
      );
    } finally {
      setReloadingModel(false);
    }
  };

  const handleCaptureFeatureTest = () => {
    if (!videoRef.current || !analysis?.landmarks || !offscreenRef.current) return;
    const vec = extractBiometricEmbedding(
      videoRef.current,
      analysis.landmarks,
      offscreenRef.current,
    );
    setSnapshotStatus(
      `Captured 128D L2-normalized facial descriptor for ${studentUsn} (quality ${(analysis.qualityScore * 100).toFixed(0)}%, depth ${(analysis.depthParallaxRatio).toFixed(3)}, dims=${vec.length}).`,
    );
  };

  return (
    <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <ScanFace className="w-5 h-5 text-blue-400" />
            Live Face Capture &amp; MediaPipe Tracking
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Real-time 468-landmark face alignment, indoor lighting check, and 128D descriptor preview
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!cameraActive ? (
            <button
              type="button"
              onClick={() => setCameraActive(true)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Camera className="w-4 h-4" />
              Start Live Face Capture
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCameraActive(false);
                setAnalysis(null);
                setError(null);
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              Stop Camera
            </button>
          )}
          <button
            type="button"
            disabled={reloadingModel}
            onClick={() => void handleReloadMediaPipe()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-50 text-blue-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reloadingModel ? 'animate-spin' : ''}`} />
            {reloadingModel ? 'Reloading...' : 'Reload MediaPipe'}
          </button>
          <button
            type="button"
            onClick={() => {
              setCameraActive(false);
              onOpenEnrollment();
            }}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
          >
            {enrollmentStatus === 'ENROLLED' ? 'Re-Enroll 3-Angle Face' : 'Enroll Face Template'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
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
      )}

      {cameraActive ? (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-7 relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border border-slate-800">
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
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div
                className={`w-40 h-52 rounded-[50%] border-2 transition-colors ${
                  analysis?.faceCount === 1 && analysis.alignedInOval
                    ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(7,13,26,0.4)]'
                    : 'border-blue-400/70 shadow-[0_0_0_9999px_rgba(7,13,26,0.48)]'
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

            {!modelReady && !error && (
              <div className="absolute inset-0 bg-[#070D1A]/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                <span>Initializing MediaPipe Face Landmarker...</span>
              </div>
            )}
          </div>

          <div className="md:col-span-5 space-y-3 text-xs">
            <div className="rounded-xl bg-[#0B1325] border border-slate-800 p-4 space-y-2.5">
              <div className="flex justify-between">
                <span className="text-slate-400">Faces Detected</span>
                <span className="font-mono text-white">{analysis?.faceCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Oval Alignment</span>
                <span className={analysis?.alignedInOval ? 'text-emerald-400 font-medium' : 'text-amber-300'}>
                  {analysis?.alignedInOval ? 'ALIGNED' : 'ADJUST'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Lighting</span>
                <span className={analysis?.lightingStatus === 'GOOD' ? 'text-emerald-400 font-mono' : 'text-amber-300 font-mono'}>
                  {analysis?.lightingStatus ?? 'CHECKING'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Frame Quality</span>
                <span className="font-mono text-white">
                  {((analysis?.qualityScore ?? 0) * 100).toFixed(0)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Eye Aspect (EAR)</span>
                <span className="font-mono text-slate-200">{(analysis?.ear ?? 0).toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">3D Depth Ratio</span>
                <span className="font-mono text-slate-200">
                  {(analysis?.depthParallaxRatio ?? 0).toFixed(3)}
                </span>
              </div>
            </div>

            {analysis?.guidanceMessage && (
              <p className="text-xs text-slate-300">{analysis.guidanceMessage}</p>
            )}

            <button
              type="button"
              disabled={!modelReady || analysis?.faceCount !== 1 || !analysis.alignedInOval}
              onClick={handleCaptureFeatureTest}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Camera className="w-4 h-4" />
              Test Live Capture Frame
            </button>

            {snapshotStatus && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                <span>{snapshotStatus}</span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-xl bg-[#0B1325] border border-slate-800/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-300">
          <span>
            Click <strong className="text-white">Start Live Face Capture</strong> to test your webcam, preview real-time 468-landmark face tracking, or verify lighting before marking attendance.
          </span>
          <span className="font-mono text-slate-400 shrink-0">
            Status: {enrollmentStatus}
          </span>
        </div>
      )}
    </div>
  );
}
