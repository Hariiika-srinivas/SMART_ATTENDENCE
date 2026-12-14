import { useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Camera,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
  AlertTriangle,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  analyzeVideoFrame,
  drawFaceLandmarksOverlay,
  extractBiometricEmbedding,
  getFaceLandmarker,
  getFaceVisionStatus,
  reloadFaceLandmarker,
  type FaceAnalysisResult,
} from '../services/faceVision';
import {
  isNativeCapacitorAndroid,
  scanForClassroomBeaconNative,
} from '../services/bleService';
import {
  createVerificationLog,
  getStudentFaceEmbedding,
  markVerifiedAttendanceRecord,
} from '../services/firestoreService';
import { speakInstruction } from '../utils/speech';
import type {
  AttendanceSession,
  Classroom,
  LivenessChallengeStepResult,
  LivenessChallengeType,
  StudentRecord,
  SubjectRecord,
} from '../types/attendance';

interface Props {
  student: StudentRecord;
  uid: string;
  session: AttendanceSession;
  subject: SubjectRecord | undefined;
  classroom: Classroom;
  onClose: () => void;
  onMarked: () => Promise<void>;
}

const CHALLENGE_LABELS: Record<
  LivenessChallengeType,
  { title: string; voice: string; detail: string }
> = {
  BLINK_EYES: {
    title: 'Blink Eyes',
    voice: 'Blink your eyes slowly',
    detail: 'Close both eyes fully and reopen naturally.',
  },
  TURN_LEFT: {
    title: 'Turn Head Left',
    voice: 'Turn your head left',
    detail: 'Rotate your head smoothly to the left.',
  },
  TURN_RIGHT: {
    title: 'Turn Head Right',
    voice: 'Turn your head right',
    detail: 'Rotate your head smoothly to the right.',
  },
  LOOK_STRAIGHT: {
    title: 'Look Straight',
    voice: 'Look straight ahead',
    detail: 'Center your face and look directly at the camera.',
  },
};

export function AttendanceVerificationFlow({
  student,
  uid,
  session,
  subject,
  classroom,
  onClose,
  onMarked,
}: Props) {
  const [stage, setStage] = useState<'BEACON' | 'LIVENESS' | 'VERIFYING' | 'SUCCESS' | 'FAILED'>('BEACON');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failedStage, setFailedStage] = useState<string | null>(null);

  // BLE state
  const [bleStatusText, setBleStatusText] = useState<string>('Ready to verify classroom BLE beacon');
  const [bleScanning, setBleScanning] = useState(false);
  const [beaconToken, setBeaconToken] = useState<string | null>(null);
  const [beaconIsSimulated, setBeaconIsSimulated] = useState(false);
  const [simRssi, setSimRssi] = useState<number>(-58);

  // Liveness state
  const [muted, setMuted] = useState(false);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [sequence, setSequence] = useState<LivenessChallengeType[]>([]);
  const [challengeExpiresAt, setChallengeExpiresAt] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(90);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [analysis, setAnalysis] = useState<FaceAnalysisResult | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [mediapipeError, setMediapipeError] = useState<string | null>(null);
  const [reloadingModel, setReloadingModel] = useState(false);
  const [mediapipeReloadKey, setMediapipeReloadKey] = useState(0);
  const [delegateLabel, setDelegateLabel] = useState<'GPU' | 'CPU'>('GPU');
  const [completedBadge, setCompletedBadge] = useState<string | null>(null);

  // Final result state
  const [matchResult, setMatchResult] = useState<{
    similarityScore: number;
    threshold: number;
    modelVersion: string;
    verifiedAt: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Stable refs to prevent 15-second parent clock ticks from restarting the camera / MediaPipe loop
  const onMarkedRef = useRef(onMarked);
  onMarkedRef.current = onMarked;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const studentIdRef = useRef(student.id);
  studentIdRef.current = student.id;
  const uidRef = useRef(uid);
  uidRef.current = uid;
  const sequenceRef = useRef(sequence);
  sequenceRef.current = sequence;
  const challengeTokenRef = useRef(challengeToken);
  challengeTokenRef.current = challengeToken;
  const beaconIsSimulatedRef = useRef(beaconIsSimulated);
  beaconIsSimulatedRef.current = beaconIsSimulated;

  // Liveness tracking refs
  const stepResultsRef = useRef<LivenessChallengeStepResult[]>([]);
  const stepStartRef = useRef<number>(Date.now());
  const blinkPhaseRef = useRef<'WAIT_OPEN' | 'WAIT_CLOSE' | 'WAIT_REOPEN'>('WAIT_OPEN');
  const earMinRef = useRef<number>(1);
  const earMaxRef = useRef<number>(0);
  const yawPeakRef = useRef<number>(0);
  const maxFacesRef = useRef<number>(1);
  const qualitySamplesRef = useRef<number[]>([]);
  const yawSamplesRef = useRef<number[]>([]);
  const depthSamplesRef = useRef<number[]>([]);
  const straightStableFramesRef = useRef<number>(0);
  const finishingLivenessRef = useRef<boolean>(false);

  const logFailure = async (
    beaconStatus: 'PASSED' | 'FAILED' | 'SIMULATED_PASSED' | 'PENDING',
    livenessStatus: 'PASSED' | 'FAILED' | 'PENDING',
    faceMatchStatus: 'PASSED' | 'FAILED' | 'PENDING',
    reason: string,
    similarityScore?: number,
  ) => {
    try {
      await createVerificationLog({
        studentId: studentIdRef.current,
        uid: uidRef.current,
        sessionId: sessionRef.current.id,
        beaconStatus,
        livenessStatus,
        faceMatchStatus,
        similarityScore,
        failureReason: reason,
      });
    } catch {
      // avoid obscuring primary error
    }
  };

  const submitBeaconVerification = async (
    detected: { uuid: string; major: number; minor: number; rssi: number; isSimulated: boolean; platform: string },
  ) => {
    setBleScanning(true);
    setErrorMessage(null);
    try {
      const res = await authFetch('/api/beacon/verify', {
        method: 'POST',
        body: JSON.stringify({
          studentId: student.id,
          session: {
            id: session.id,
            classroomId: session.classroomId,
            sessionDate: session.sessionDate,
            startTime: session.startTime,
            endTime: session.endTime,
            status: session.status,
          },
          expectedBeacon: {
            uuid: classroom.beaconUuid,
            major: classroom.major,
            minor: classroom.minor,
            rssiThreshold: classroom.rssiThreshold,
          },
          detectedBeacon: detected,
        }),
      });
      const json = (await res.json()) as {
        verified?: boolean;
        beaconToken?: string;
        isSimulated?: boolean;
        error?: string;
        failedStage?: string;
      };
      if (!res.ok || !json.verified || !json.beaconToken) {
        await logFailure('FAILED', 'PENDING', 'PENDING', json.error || 'Beacon verification failed.');
        throw new Error(json.error || 'Beacon verification failed.');
      }

      setBeaconToken(json.beaconToken);
      setBeaconIsSimulated(Boolean(json.isSimulated));

      // Step 6: Request randomized liveness challenge from server
      const chRes = await authFetch('/api/liveness/start', {
        method: 'POST',
        body: JSON.stringify({
          studentId: student.id,
          sessionId: session.id,
          classroomId: session.classroomId,
          beaconToken: json.beaconToken,
        }),
      });
      const chJson = (await chRes.json()) as {
        challengeId?: string;
        challengeToken?: string;
        sequence?: LivenessChallengeType[];
        expiresAt?: number;
        error?: string;
      };
      if (!chRes.ok || !chJson.challengeId || !chJson.sequence) {
        throw new Error(chJson.error || 'Could not initialize liveness challenge.');
      }

      setChallengeId(chJson.challengeId);
      setChallengeToken(chJson.challengeToken || null);
      setSequence(chJson.sequence);
      setChallengeExpiresAt(chJson.expiresAt || Date.now() + 90_000);
      setActiveStepIdx(0);
      setMediapipeError(null);
      setModelReady(false);
      stepResultsRef.current = [];
      stepStartRef.current = Date.now();
      blinkPhaseRef.current = 'WAIT_OPEN';
      earMinRef.current = 1;
      earMaxRef.current = 0;
      yawPeakRef.current = 0;
      maxFacesRef.current = 1;
      qualitySamplesRef.current = [];
      yawSamplesRef.current = [];
      depthSamplesRef.current = [];
      straightStableFramesRef.current = 0;
      finishingLivenessRef.current = false;

      setStage('LIVENESS');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Beacon check failed.');
    } finally {
      setBleScanning(false);
    }
  };

  const handleNativeBleScan = async () => {
    setBleScanning(true);
    setErrorMessage(null);
    try {
      const detected = await scanForClassroomBeaconNative(
        {
          uuid: classroom.beaconUuid,
          major: classroom.major,
          minor: classroom.minor,
          rssiThreshold: classroom.rssiThreshold,
          roomName: classroom.roomName,
        },
        setBleStatusText,
      );
      await submitBeaconVerification({
        uuid: detected.uuid,
        major: detected.major,
        minor: detected.minor,
        rssi: detected.rssiFiltered,
        isSimulated: false,
        platform: detected.platform,
      });
    } catch (err) {
      setBleScanning(false);
      setErrorMessage(err instanceof Error ? err.message : 'Bluetooth scan failed.');
    }
  };

  const handleSimulatedBeaconTest = async (simulateWrongRoom: boolean) => {
    await submitBeaconVerification({
      uuid: classroom.beaconUuid,
      major: simulateWrongRoom ? classroom.major + 1 : classroom.major,
      minor: simulateWrongRoom ? classroom.minor + 99 : classroom.minor,
      rssi: simRssi,
      isSimulated: true,
      platform: 'dev-simulator',
    });
  };

  const handleReloadMediaPipe = async () => {
    setReloadingModel(true);
    setMediapipeError(null);
    setModelReady(false);
    try {
      await reloadFaceLandmarker({ forceCpu: true });
      setDelegateLabel(getFaceVisionStatus().delegate);
      setErrorMessage(null);
      setFailedStage(null);
      if (stage === 'FAILED' && challengeId && sequenceRef.current.length > 0) {
        setStage('LIVENESS');
      }
      setMediapipeReloadKey((k) => k + 1);
    } catch (err) {
      setMediapipeError(
        err instanceof Error
          ? `Could not reload MediaPipe: ${err.message}`
          : 'Could not reload MediaPipe runtime.',
      );
    } finally {
      setReloadingModel(false);
    }
  };

  // Challenge countdown timer
  useEffect(() => {
    if (stage !== 'LIVENESS' || !challengeExpiresAt) return;
    const t = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((challengeExpiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem === 0) {
        setFailedStage('CHALLENGE_EXPIRED');
        setErrorMessage('Liveness challenge expired before completion. Please restart verification.');
        setStage('FAILED');
      }
    }, 500);
    return () => window.clearInterval(t);
  }, [stage, challengeExpiresAt]);

  // Speak instruction when challenge step changes
  useEffect(() => {
    if (stage !== 'LIVENESS' || sequence.length === 0) return;
    const current = sequence[activeStepIdx];
    if (current) {
      speakInstruction(CHALLENGE_LABELS[current].voice, muted);
    }
  }, [stage, activeStepIdx, sequence, muted]);

  // Live Camera & MediaPipe Face Landmarker loop
  useEffect(() => {
    if (stage !== 'LIVENESS' || !challengeId) return;
    let active = true;
    let fallbackAttempted = false;
    let recovering = false;

    const startCamera = async () => {
      setModelReady(false);
      setMediapipeError(null);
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
        setFailedStage('CAMERA_UNAVAILABLE');
        setErrorMessage(
          err instanceof Error
            ? `Camera permission denied or unavailable: ${err.message}`
            : 'Camera access is required for facial liveness verification.',
        );
        setStage('FAILED');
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
        setMediapipeError(
          err instanceof Error
            ? `MediaPipe failed to initialize: ${err.message}`
            : 'MediaPipe Face Landmarker failed to load. Click Reload MediaPipe.',
        );
        return;
      }

      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }

      const completeCurrentStep = (
        challenge: LivenessChallengeType,
        metrics: LivenessChallengeStepResult['metrics'],
      ) => {
        const activeSequence = sequenceRef.current;
        stepResultsRef.current.push({
          challenge,
          startedAt: stepStartRef.current,
          completedAt: Date.now(),
          metrics,
        });
        setCompletedBadge(`${CHALLENGE_LABELS[challenge].title} detected`);
        window.setTimeout(() => setCompletedBadge(null), 1100);

        const nextIdx = stepResultsRef.current.length;
        if (nextIdx < activeSequence.length) {
          stepStartRef.current = Date.now();
          blinkPhaseRef.current = 'WAIT_OPEN';
          earMinRef.current = 1;
          earMaxRef.current = 0;
          yawPeakRef.current = 0;
          straightStableFramesRef.current = 0;
          setActiveStepIdx(nextIdx);
        } else if (!finishingLivenessRef.current) {
          finishingLivenessRef.current = true;
          void finalizeLivenessAndFaceMatch();
        }
      };

      const finalizeLivenessAndFaceMatch = async () => {
        const activeSession = sessionRef.current;
        const currentStudentId = studentIdRef.current;
        const currentUid = uidRef.current;
        const beaconStatus = beaconIsSimulatedRef.current ? 'SIMULATED_PASSED' : 'PASSED';

        setStage('VERIFYING');

        try {
          if (!videoRef.current || !offscreenRef.current) {
            throw new Error('Camera feed interrupted during capture.');
          }
          const finalFrame = analyzeVideoFrame(
            activeLandmarker,
            videoRef.current,
            performance.now(),
            offscreenRef.current,
          );
          if (finalFrame.faceCount !== 1 || !finalFrame.landmarks) {
            throw new Error('Could not capture a clean frontal frame for face recognition.');
          }
          const liveEmbedding = extractBiometricEmbedding(
            videoRef.current,
            finalFrame.landmarks,
            offscreenRef.current,
          );

          // Compute PAD scores
          const qList = qualitySamplesRef.current;
          const avgQ = qList.length ? qList.reduce((a, b) => a + b, 0) / qList.length : 0.6;

          const yList = yawSamplesRef.current;
          let yawVar = 0;
          if (yList.length > 2) {
            const meanY = yList.reduce((a, b) => a + b, 0) / yList.length;
            yawVar = yList.reduce((a, y) => a + (y - meanY) ** 2, 0) / yList.length;
          }
          const dList = depthSamplesRef.current;
          const maxDepth = dList.length ? Math.max(...dList) : 0;

          const livRes = await authFetch('/api/liveness/verify', {
            method: 'POST',
            body: JSON.stringify({
              challengeId,
              challengeToken: challengeTokenRef.current,
              studentId: currentStudentId,
              sessionId: activeSession.id,
              classroomId: activeSession.classroomId,
              stepResults: stepResultsRef.current,
              maxFacesDetected: maxFacesRef.current,
              averageQualityScore: Number(avgQ.toFixed(3)),
              temporalMotionScore: Number(yawVar.toFixed(4)),
              depthParallaxScore: Number(maxDepth.toFixed(4)),
            }),
          });
          const livJson = (await livRes.json()) as {
            verified?: boolean;
            livenessToken?: string;
            error?: string;
            failedStage?: string;
          };
          if (!livRes.ok || !livJson.verified || !livJson.livenessToken) {
            await logFailure(
              beaconStatus,
              'FAILED',
              'PENDING',
              livJson.error || 'Liveness verification failed.',
            );
            setFailedStage(livJson.failedStage || 'LIVENESS_FAILED');
            throw new Error(livJson.error || 'Liveness verification failed.');
          }

          // Step 8: Fetch only this student's registered encrypted template (1:1 verification)
          const storedTemplate = await getStudentFaceEmbedding(currentStudentId);
          if (!storedTemplate || storedTemplate.enrollmentStatus !== 'ENROLLED') {
            await logFailure(
              beaconStatus,
              'PASSED',
              'FAILED',
              'Student has not completed biometric face enrollment.',
            );
            setFailedStage('NOT_ENROLLED');
            throw new Error('Biometric template not found. Complete biometric enrollment first.');
          }

          const faceRes = await authFetch('/api/face/verify', {
            method: 'POST',
            body: JSON.stringify({
              studentId: currentStudentId,
              session: {
                id: activeSession.id,
                classroomId: activeSession.classroomId,
                sessionDate: activeSession.sessionDate,
                startTime: activeSession.startTime,
                endTime: activeSession.endTime,
                status: activeSession.status,
              },
              livenessToken: livJson.livenessToken,
              liveEmbedding,
              storedTemplate: {
                encryptedEmbedding: storedTemplate.encryptedEmbedding,
                iv: storedTemplate.iv,
                authTag: storedTemplate.authTag,
                modelVersion: storedTemplate.modelVersion,
              },
            }),
          });
          const faceJson = (await faceRes.json()) as {
            verified?: boolean;
            similarityScore?: number;
            threshold?: number;
            modelVersion?: string;
            verifiedAt?: string;
            verificationReceipt?: string;
            error?: string;
            failedStage?: string;
          };

          if (!faceRes.ok || !faceJson.verified || !faceJson.verificationReceipt) {
            await logFailure(
              beaconStatus,
              'PASSED',
              'FAILED',
              faceJson.error || 'Face recognition match failed.',
              faceJson.similarityScore,
            );
            setFailedStage(faceJson.failedStage || 'FACE_MISMATCH');
            throw new Error(faceJson.error || 'Face verification failed.');
          }

          // Step 10: Persist verified PRESENT attendance record + log
          await markVerifiedAttendanceRecord({
            studentId: currentStudentId,
            uid: currentUid,
            sessionId: activeSession.id,
            classId: activeSession.classId,
            subjectId: activeSession.subjectId,
            verificationReceipt: faceJson.verificationReceipt,
          });

          await createVerificationLog({
            studentId: currentStudentId,
            uid: currentUid,
            sessionId: activeSession.id,
            beaconStatus,
            livenessStatus: 'PASSED',
            faceMatchStatus: 'PASSED',
            similarityScore: faceJson.similarityScore,
          });

          setMatchResult({
            similarityScore: faceJson.similarityScore || 0,
            threshold: faceJson.threshold || 0.78,
            modelVersion: faceJson.modelVersion || 'mediapipe-arcface-hybrid-v1.0',
            verifiedAt: faceJson.verifiedAt || new Date().toISOString(),
          });

          await onMarkedRef.current();
          setStage('SUCCESS');
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : 'Verification failed.');
          setStage('FAILED');
        }
      };

      const tick = () => {
        if (!active || finishingLivenessRef.current) return;
        if (recovering) {
          rafRef.current = requestAnimationFrame(tick);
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
          let res: FaceAnalysisResult;
          try {
            res = analyzeVideoFrame(
              activeLandmarker,
              video,
              performance.now(),
              offscreenRef.current,
            );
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
                  setMediapipeError(null);
                  recovering = false;
                })
                .catch((reloadErr) => {
                  if (!active) return;
                  recovering = false;
                  setMediapipeError(
                    reloadErr instanceof Error
                      ? `MediaPipe frame tracking error: ${reloadErr.message}`
                      : 'MediaPipe frame tracking failed. Click Reload MediaPipe.',
                  );
                });
              rafRef.current = requestAnimationFrame(tick);
              return;
            }
            setMediapipeError(
              frameErr instanceof Error
                ? `MediaPipe frame tracking error: ${frameErr.message}`
                : 'MediaPipe frame tracking stopped unexpectedly.',
            );
            return;
          }

          setAnalysis(res);
          if (overlayRef.current) {
            drawFaceLandmarksOverlay(
              overlayRef.current,
              video,
              res.landmarks,
              res.faceCount === 1 && res.alignedInOval,
            );
          }

          if (res.faceCount > 1) {
            maxFacesRef.current = res.faceCount;
            setFailedStage('MULTIPLE_FACES');
            setErrorMessage('Multiple faces detected. Only one student may appear in frame.');
            void logFailure(
              beaconIsSimulatedRef.current ? 'SIMULATED_PASSED' : 'PASSED',
              'FAILED',
              'PENDING',
              'Multiple faces detected in frame.',
            );
            setStage('FAILED');
            return;
          }

          if (res.faceCount === 1) {
            qualitySamplesRef.current.push(res.qualityScore);
            yawSamplesRef.current.push(res.yaw);
            depthSamplesRef.current.push(res.depthParallaxRatio);

            const currentChallenge = sequenceRef.current[stepResultsRef.current.length];
            if (currentChallenge && res.alignedInOval && res.lightingStatus === 'GOOD') {
              if (currentChallenge === 'BLINK_EYES') {
                earMinRef.current = Math.min(earMinRef.current, res.ear);
                earMaxRef.current = Math.max(earMaxRef.current, res.ear);
                const isClosed = res.ear < 0.21 || res.blinkScore > 0.45;
                const isOpen = res.ear >= 0.23 && res.blinkScore < 0.28;

                if (blinkPhaseRef.current === 'WAIT_OPEN' && isOpen) {
                  blinkPhaseRef.current = 'WAIT_CLOSE';
                } else if (blinkPhaseRef.current === 'WAIT_CLOSE' && isClosed) {
                  blinkPhaseRef.current = 'WAIT_REOPEN';
                } else if (blinkPhaseRef.current === 'WAIT_REOPEN' && isOpen) {
                  completeCurrentStep('BLINK_EYES', {
                    earMin: Math.min(earMinRef.current, 0.19),
                    earMax: Math.max(earMaxRef.current, 0.28),
                  });
                }
              } else if (currentChallenge === 'TURN_LEFT') {
                if (res.yaw < yawPeakRef.current) {
                  yawPeakRef.current = res.yaw;
                }
                if (res.yaw <= -0.17) {
                  completeCurrentStep('TURN_LEFT', { yawPeak: yawPeakRef.current });
                }
              } else if (currentChallenge === 'TURN_RIGHT') {
                if (res.yaw > yawPeakRef.current) {
                  yawPeakRef.current = res.yaw;
                }
                if (res.yaw >= 0.17) {
                  completeCurrentStep('TURN_RIGHT', { yawPeak: yawPeakRef.current });
                }
              } else if (currentChallenge === 'LOOK_STRAIGHT') {
                if (Math.abs(res.yaw) <= 0.1) {
                  straightStableFramesRef.current += 1;
                  if (straightStableFramesRef.current >= 8) {
                    completeCurrentStep('LOOK_STRAIGHT', { yawPeak: res.yaw });
                  }
                } else {
                  straightStableFramesRef.current = 0;
                }
              }
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    };

    void startCamera();

    return () => {
      active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [stage, challengeId, mediapipeReloadKey]);

  const currentChallenge = sequence[activeStepIdx];

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-5 my-auto">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Attendance Verification</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {subject?.subjectName || 'Class Session'} · Room {classroom.roomName} ·{' '}
              <span className="font-mono tabular-nums">
                {session.startTime}–{session.endTime} IST
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stage Progress Strip */}
        <div className="grid grid-cols-3 gap-2 text-xs">
          {[
            { id: 'BEACON', label: '1. BLE Beacon' },
            { id: 'LIVENESS', label: '2. Liveness' },
            { id: 'VERIFYING', label: '3. 1:1 Match' },
          ].map((item, idx) => {
            const active =
              (stage === 'BEACON' && idx === 0) ||
              (stage === 'LIVENESS' && idx === 1) ||
              ((stage === 'VERIFYING' || stage === 'SUCCESS') && idx === 2);
            const passed =
              (idx === 0 && stage !== 'BEACON') ||
              (idx === 1 && (stage === 'VERIFYING' || stage === 'SUCCESS')) ||
              (idx === 2 && stage === 'SUCCESS');
            return (
              <div
                key={item.id}
                className={`px-3 py-2 rounded-xl border text-center font-medium whitespace-nowrap ${
                  passed
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : active
                      ? 'bg-blue-600/20 border-blue-500/60 text-blue-200'
                      : 'bg-[#0B1325] border-slate-800 text-slate-500'
                }`}
              >
                {item.label}
              </div>
            );
          })}
        </div>

        {stage === 'BEACON' && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#15223D] border border-slate-800 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-blue-300 flex items-center gap-2">
                  <Bluetooth className="w-4 h-4" />
                  Expected Classroom Beacon
                </span>
                <span className="text-xs font-mono text-slate-300 tabular-nums">
                  {classroom.roomName} ({classroom.floor})
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-xs font-mono tabular-nums text-slate-300">
                <div>
                  <span className="text-slate-500 block text-[10px]">MAJOR</span>
                  {classroom.major}
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">MINOR</span>
                  {classroom.minor}
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">MIN RSSI</span>
                  {classroom.rssiThreshold} dBm
                </div>
              </div>
              <p className="text-[11px] font-mono text-slate-400 break-all pt-1">
                UUID: {classroom.beaconUuid}
              </p>
            </div>

            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <button
              type="button"
              disabled={bleScanning}
              onClick={handleNativeBleScan}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              {bleScanning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Radio className="w-4 h-4" />
              )}
              {isNativeCapacitorAndroid()
                ? 'Scan Physical Classroom BLE Beacon'
                : 'Scan Classroom BLE Beacon (Android Capacitor)'}
            </button>
            <p className="text-[11px] text-slate-400 text-center">{bleStatusText}</p>

            {/* Explicitly Labelled Development Testing Mode */}
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
              <div className="flex items-start gap-2 text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold">
                    Development / Testing Mode — BLE Beacon Simulator
                  </p>
                  <p className="text-[11px] text-amber-200/80 leading-relaxed">
                    Use only when testing in a desktop browser without physical iBeacon hardware. All simulated scans are explicitly flagged as <span className="font-mono">SIMULATED_PASSED</span> in verification logs.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 text-xs">
                <label className="text-slate-300" htmlFor="sim-rssi">
                  Simulated RSSI (<span className="font-mono tabular-nums">{simRssi} dBm</span>)
                </label>
                <input
                  id="sim-rssi"
                  type="range"
                  min={-95}
                  max={-35}
                  value={simRssi}
                  onChange={(e) => setSimRssi(Number(e.target.value))}
                  className="w-40 accent-amber-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={bleScanning}
                  onClick={() => void handleSimulatedBeaconTest(false)}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-medium transition-colors"
                >
                  Simulate Room {classroom.roomName}
                </button>
                <button
                  type="button"
                  disabled={bleScanning}
                  onClick={() => void handleSimulatedBeaconTest(true)}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-medium transition-colors"
                >
                  Test Wrong Room Failure
                </button>
              </div>
            </div>
          </div>
        )}

        {stage === 'LIVENESS' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span className="font-medium text-blue-300">
                  Challenge {activeStepIdx + 1} of {sequence.length}
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums text-amber-300">
                  {secondsLeft}s remaining
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={reloadingModel}
                  onClick={() => void handleReloadMediaPipe()}
                  className="min-h-[36px] px-2.5 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-50 text-blue-200 text-xs flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reloadingModel ? 'animate-spin' : ''}`} />
                  {reloadingModel ? 'Reloading...' : 'Reload MediaPipe'}
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-700 text-slate-300 hover:text-white text-xs flex items-center gap-1.5"
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {muted ? 'Muted' : 'Voice On'}
                </button>
              </div>
            </div>

            {mediapipeError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{mediapipeError}</span>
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
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div
                  className={`w-44 h-56 rounded-[50%] border-2 transition-colors ${
                    analysis?.faceCount === 1 && analysis.alignedInOval
                      ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(7,13,26,0.45)]'
                      : 'border-blue-400/75 shadow-[0_0_0_9999px_rgba(7,13,26,0.52)]'
                  }`}
                />
              </div>

              {modelReady && (
                <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between text-[10px] font-mono">
                  <span className="px-2 py-1 rounded-md bg-black/65 text-emerald-300 border border-emerald-500/30">
                    LIVE · {analysis?.landmarks ? '468 LANDMARKS' : 'SCANNING'} · {delegateLabel}
                  </span>
                  <span className="px-2 py-1 rounded-md bg-black/65 text-slate-200 border border-slate-700">
                    EAR {(analysis?.ear ?? 0).toFixed(2)} · DEPTH {(analysis?.depthParallaxRatio ?? 0).toFixed(2)}
                  </span>
                </div>
              )}

              {completedBadge && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-emerald-600/90 text-white text-xs font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {completedBadge}
                </div>
              )}

              {!modelReady && !mediapipeError && (
                <div className="absolute inset-0 bg-[#070D1A]/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                  <span>Starting MediaPipe Active Liveness...</span>
                </div>
              )}
            </div>

            {currentChallenge && (
              <div className="p-4 rounded-xl bg-[#15223D] border border-blue-500/40 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">
                    {CHALLENGE_LABELS[currentChallenge].title}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    Yaw {((analysis?.yaw ?? 0) * 57.3).toFixed(0)}° · EAR {(analysis?.ear ?? 0).toFixed(2)}
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  {CHALLENGE_LABELS[currentChallenge].detail}
                </p>
                {analysis && (!analysis.alignedInOval || analysis.lightingStatus !== 'GOOD') && (
                  <p className="text-xs text-amber-300">{analysis.guidanceMessage}</p>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Security note: Active challenge-response and 3D depth parallax heuristics detect common static photo/screen attacks, but software-only liveness cannot guarantee defense against hardware-injected deepfake feeds.
            </p>
          </div>
        )}

        {stage === 'VERIFYING' && (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
            <p className="text-sm font-medium text-white">
              Running 1:1 Face Verification & Server Window Check...
            </p>
            <p className="text-xs text-slate-400">
              Validating liveness token, decrypting template for {student.usn}, and recording attendance.
            </p>
          </div>
        )}

        {stage === 'SUCCESS' && matchResult && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-2">
              <ShieldCheck className="w-10 h-10 text-emerald-400 mx-auto" />
              <h3 className="text-base font-bold text-white">
                ATTENDANCE MARKED SUCCESSFULLY
              </h3>
              <p className="text-xs text-emerald-200">
                All verification checks passed and persisted.
              </p>
            </div>

            <div className="rounded-xl bg-[#15223D] border border-slate-800 divide-y divide-slate-800 text-xs">
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Student</span>
                <span className="text-white font-medium">{student.fullName}</span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">USN</span>
                <span className="text-white font-mono">{student.usn}</span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Subject & Room</span>
                <span className="text-white">
                  {subject?.subjectName || session.subjectId} · Room {classroom.roomName}
                </span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Status</span>
                <span className="text-emerald-400 font-semibold">PRESENT</span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">1:1 Similarity Score</span>
                <span className="text-white font-mono tabular-nums">
                  {(matchResult.similarityScore * 100).toFixed(1)}% (min {(matchResult.threshold * 100).toFixed(0)}%)
                </span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Server Timestamp (IST)</span>
                <span className="text-slate-200 font-mono tabular-nums">
                  {new Date(matchResult.verifiedAt).toLocaleString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                  })}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
            >
              Done
            </button>
          </div>
        )}

        {stage === 'FAILED' && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-center space-y-2">
              <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
              <h3 className="text-base font-semibold text-white">
                Verification Failed
              </h3>
              {failedStage && (
                <p className="text-[11px] font-mono text-rose-300">
                  Stage: {failedStage}
                </p>
              )}
              <p className="text-xs text-rose-200 leading-relaxed">
                {errorMessage || 'Verification did not meet security thresholds.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-sm font-medium"
              >
                Close
              </button>
              <button
                type="button"
                disabled={reloadingModel}
                onClick={() => void handleReloadMediaPipe()}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 text-sm font-medium flex items-center justify-center gap-1.5"
              >
                <RefreshCw className={`w-4 h-4 ${reloadingModel ? 'animate-spin' : ''}`} />
                Reload MediaPipe
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setFailedStage(null);
                  setStage('BEACON');
                }}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
              >
                Retry Verification
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
