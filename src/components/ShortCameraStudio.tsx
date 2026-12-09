import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  FolderHeart,
  ImagePlus,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Sparkles,
  Square,
  Timer,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import { OFFICIAL_HD_THUMBNAILS, TRENDING_SOUNDS } from '../data/seed';
import { UserSession, VibeMood, VideoItem } from '../types';
import { formatTimeSec, saveMediaBlob } from '../utils/db';
import { PLAYVIBE_COMPANY_LOGO_SVG } from './BrandLogo';

interface ShortCameraStudioProps {
  user: UserSession | null;
  allVibes?: VideoItem[];
  prefillAudio?: string;
  duetWith?: string;
  bottomModeBar?: React.ReactNode;
  onClose: () => void;
  onPublish: (video: VideoItem) => void;
}

type ShortFilterId = 'normal' | 'warm' | 'cyber' | 'mono' | 'vivid';
type ShortEffectId = 'Normal' | 'Neon Glow' | 'Sparkles ✨' | 'Retro' | 'Color Pop';

const FILTER_PRESETS: { id: ShortFilterId; label: string; css: string; swatch: string }[] = [
  { id: 'normal', label: 'Normal', css: 'none', swatch: 'linear-gradient(135deg,#ffffff,#cbd5e1)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.28) saturate(1.35) brightness(1.04)', swatch: 'linear-gradient(135deg,#fb923c,#fde047)' },
  { id: 'cyber', label: 'Cyber', css: 'hue-rotate(185deg) saturate(1.45) contrast(1.08)', swatch: 'linear-gradient(135deg,#00E5FF,#8B5CF6)' },
  { id: 'vivid', label: 'Vivid', css: 'saturate(1.6) contrast(1.1)', swatch: 'linear-gradient(135deg,#ec4899,#f97316)' },
  { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.15)', swatch: 'linear-gradient(135deg,#94a3b8,#0f172a)' },
];

const EFFECT_PRESETS: ShortEffectId[] = ['Normal', 'Neon Glow', 'Sparkles ✨', 'Retro', 'Color Pop'];

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const t of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(t)) return t;
    } catch {
      // continue
    }
  }
  return '';
}

export const ShortCameraStudio: React.FC<ShortCameraStudioProps> = ({
  user,
  allVibes = [],
  prefillAudio,
  duetWith,
  bottomModeBar,
  onClose,
  onPublish,
}) => {
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const soundAudioRef = useRef<HTMLVideoElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const phoneAudioInputRef = useRef<HTMLInputElement>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const fallbackRafRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const recordTickRef = useRef<number | null>(null);
  const isStudioFallbackRef = useRef(false);
  const capturedThumbRef = useRef('');

  // Camera & Recording Controls
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [studioModeActive, setStudioModeActive] = useState(false);
  const [timerSec, setTimerSec] = useState<0 | 3 | 10>(0);
  const [countdownLeft, setCountdownLeft] = useState<number>(0);
  const [clipDurationSec, setClipDurationSec] = useState<15 | 30 | 60>(15);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [retouchOn, setRetouchOn] = useState(false);
  const [activeFilter, setActiveFilter] = useState<ShortFilterId>('normal');
  const [activeEffect, setActiveEffect] = useState<ShortEffectId>('Normal');
  const [effectsBarOpen, setEffectsBarOpen] = useState(false);
  const [filterBarOpen, setFilterBarOpen] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordElapsed, setRecordElapsed] = useState(0);

  // Sound Drawer
  const [soundDrawerOpen, setSoundDrawerOpen] = useState(false);
  const [soundTab, setSoundTab] = useState<'trending' | 'saved' | 'phone'>('trending');
  const [selectedSoundTitle, setSelectedSoundTitle] = useState(prefillAudio || '');
  const [selectedSoundUrl, setSelectedSoundUrl] = useState('');
  const [localSoundFile, setLocalSoundFile] = useState<File | null>(null);
  const [previewingSoundId, setPreviewingSoundId] = useState<string | null>(null);

  // Recorded / Picked Clip Review State
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [reviewUrl, setReviewUrl] = useState('');
  const [title, setTitle] = useState(duetWith ? `Duet with @${duetWith}` : '');
  const [mood, setMood] = useState<Exclude<VibeMood, 'All'>>('DJ Beat 💃');
  const [publishing, setPublishing] = useState(false);

  const savedSoundsList = useMemo(() => {
    const seen = new Set<string>();
    const list: { id: string; title: string; creator: string; url: string; durationLabel: string }[] = [];
    for (const v of allVibes) {
      const sTitle = v.shortSoundTitle || v.audioTitle;
      const sUrl = v.shortSoundUrl || v.videoUrl;
      if (sTitle && sUrl && !seen.has(sTitle.toLowerCase())) {
        seen.add(sTitle.toLowerCase());
        list.push({
          id: `saved-${v.id}`,
          title: sTitle,
          creator: `@${v.channelHandle}`,
          url: sUrl,
          durationLabel: v.durationLabel,
        });
      }
    }
    return list;
  }, [allVibes]);

  const stopSoundPreview = useCallback(() => {
    const el = soundAudioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setPreviewingSoundId(null);
  }, []);

  const stopCameraAndTimers = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (fallbackRafRef.current !== null) {
      cancelAnimationFrame(fallbackRafRef.current);
      fallbackRafRef.current = null;
    }
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (recordTickRef.current !== null) {
      window.clearInterval(recordTickRef.current);
      recordTickRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
  }, []);

  const activateStudioCameraFallback = useCallback(() => {
    isStudioFallbackRef.current = true;
    setStudioModeActive(true);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (fallbackRafRef.current !== null) {
      cancelAnimationFrame(fallbackRafRef.current);
      fallbackRafRef.current = null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext('2d');
    let tick = 0;

    const draw = () => {
      if (ctx) {
        tick += 0.035;
        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        grad.addColorStop(0, '#090D16');
        grad.addColorStop(0.5, '#13203A');
        grad.addColorStop(1, '#083344');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const cx = canvas.width / 2 + Math.cos(tick) * 70;
        const cy = canvas.height / 2 + Math.sin(tick * 0.9) * 110;
        const glow = ctx.createRadialGradient(cx, cy, 30, cx, cy, 340);
        glow.addColorStop(0, 'rgba(0, 229, 255, 0.45)');
        glow.addColorStop(0.55, 'rgba(139, 92, 246, 0.25)');
        glow.addColorStop(1, 'rgba(9, 13, 22, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = 'bold 34px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('PlayVibe 9:16 Studio', canvas.width / 2, canvas.height / 2 - 10);
        ctx.fillStyle = 'rgba(0, 229, 255, 0.85)';
        ctx.font = '20px sans-serif';
        ctx.fillText('Tap ⏺️ to Record or 🖼️ Add Video', canvas.width / 2, canvas.height / 2 + 30);
      }
      fallbackRafRef.current = requestAnimationFrame(draw);
    };
    draw();

    const capFn = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream;
    if (typeof capFn === 'function') {
      const stream = capFn.call(canvas, 24);
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        liveVideoRef.current.play().catch(() => {});
      }
    }
  }, []);

  const startCamera = useCallback(
    async (requestedFacing: 'user' | 'environment') => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (fallbackRafRef.current !== null) {
        cancelAnimationFrame(fallbackRafRef.current);
        fallbackRafRef.current = null;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        activateStudioCameraFallback();
        return;
      }

      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: requestedFacing },
          audio: true,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: requestedFacing } },
            audio: false,
          });
        } catch {
          activateStudioCameraFallback();
          return;
        }
      }

      isStudioFallbackRef.current = false;
      setStudioModeActive(false);
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        try {
          await liveVideoRef.current.play();
        } catch {
          // autoplay fallback
        }
      }
    },
    [activateStudioCameraFallback]
  );

  useEffect(() => {
    if (!reviewUrl) {
      void startCamera(facingMode);
    }
    return () => {
      stopCameraAndTimers();
      stopSoundPreview();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Combined live CSS filter string
  const combinedFilterCss = useMemo(() => {
    const parts: string[] = [];
    const preset = FILTER_PRESETS.find((f) => f.id === activeFilter);
    if (preset && preset.css !== 'none') parts.push(preset.css);
    if (retouchOn) parts.push('brightness(1.08) contrast(1.03) saturate(1.06)');
    if (activeEffect === 'Retro') parts.push('sepia(0.35) contrast(1.12)');
    if (activeEffect === 'Color Pop') parts.push('saturate(1.75) contrast(1.08)');
    return parts.length > 0 ? parts.join(' ') : 'none';
  }, [activeFilter, retouchOn, activeEffect]);

  const finishAndOpenReview = useCallback(
    (blob: Blob | null, url: string) => {
      if (recordTickRef.current !== null) {
        window.clearInterval(recordTickRef.current);
        recordTickRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setIsRecording(false);
      stopCameraAndTimers();
      if (blob) setRecordedBlob(blob);
      setReviewUrl(url);
    },
    [stopCameraAndTimers]
  );

  const stopRecording = useCallback(() => {
    if (recordTickRef.current !== null) {
      window.clearInterval(recordTickRef.current);
      recordTickRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        setIsRecording(false);
      }
    } else {
      setIsRecording(false);
    }
  }, []);

  const beginActualRecording = useCallback(async () => {
    if (!streamRef.current) {
      await startCamera(facingMode);
    }

    const vid = liveVideoRef.current;
    // Capture instant cover thumbnail from current camera frame
    if (vid && vid.readyState >= 2) {
      try {
        const snap = document.createElement('canvas');
        snap.width = vid.videoWidth || 720;
        snap.height = vid.videoHeight || 1280;
        const sctx = snap.getContext('2d');
        if (sctx) {
          sctx.filter = combinedFilterCss;
          sctx.drawImage(vid, 0, 0, snap.width, snap.height);
          capturedThumbRef.current = snap.toDataURL('image/jpeg', 0.85);
        }
      } catch {
        // ignore snapshot error
      }
    }

    chunksRef.current = [];
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext('2d');

    const renderFrame = () => {
      if (ctx && liveVideoRef.current && liveVideoRef.current.readyState >= 2) {
        ctx.save();
        ctx.filter = combinedFilterCss;
        const vEl = liveVideoRef.current;
        const vw = vEl.videoWidth || 720;
        const vh = vEl.videoHeight || 1280;
        const scale = Math.max(canvas.width / vw, canvas.height / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        const dx = (canvas.width - dw) / 2;
        const dy = (canvas.height - dh) / 2;
        if (facingMode === 'user' && !isStudioFallbackRef.current) {
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
        }
        try {
          ctx.drawImage(vEl, dx, dy, dw, dh);
        } catch {
          // ignore draw error
        }
        ctx.restore();
      }
      rafRef.current = requestAnimationFrame(renderFrame);
    };
    renderFrame();

    let recStream: MediaStream | null = null;
    const capFn = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream;
    if (typeof capFn === 'function') {
      recStream = capFn.call(canvas, 24);
      if (streamRef.current) {
        streamRef.current.getAudioTracks().forEach((tr) => recStream?.addTrack(tr));
      }
    } else if (streamRef.current) {
      recStream = streamRef.current;
    }

    // Play selected background sound softly if chosen
    if (selectedSoundUrl && soundAudioRef.current) {
      soundAudioRef.current.src = selectedSoundUrl;
      soundAudioRef.current.playbackRate = speed;
      soundAudioRef.current.play().catch(() => {});
    }

    if (recStream && typeof MediaRecorder !== 'undefined') {
      try {
        const mime = pickSupportedMimeType();
        const rec = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };
        rec.onstop = () => {
          stopSoundPreview();
          const finalMime = rec.mimeType || 'video/webm';
          const blob = chunksRef.current.length > 0 ? new Blob(chunksRef.current, { type: finalMime }) : null;
          if (blob && blob.size > 0) {
            const url = URL.createObjectURL(blob);
            finishAndOpenReview(blob, url);
          } else {
            setIsRecording(false);
          }
        };
        mediaRecorderRef.current = rec;
        rec.start(250);
      } catch {
        setIsRecording(false);
        return;
      }
    }

    setRecordElapsed(0);
    setIsRecording(true);
    const startMs = Date.now();
    recordTickRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startMs) / 1000);
      setRecordElapsed(elapsed);
      if (elapsed >= clipDurationSec) {
        stopRecording();
      }
    }, 250);
  }, [
    clipDurationSec,
    combinedFilterCss,
    facingMode,
    finishAndOpenReview,
    selectedSoundUrl,
    speed,
    startCamera,
    stopRecording,
    stopSoundPreview,
  ]);

  const handleRecordPress = () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    if (countdownLeft > 0) return;

    // If getUserMedia was blocked by preview iframe, launch real phone camera directly
    if (studioModeActive || !streamRef.current || isStudioFallbackRef.current) {
      nativeCameraInputRef.current?.click();
      return;
    }

    if (timerSec > 0) {
      let rem: number = timerSec;
      setCountdownLeft(rem);
      countdownTimerRef.current = window.setInterval(() => {
        rem -= 1;
        if (rem <= 0) {
          if (countdownTimerRef.current !== null) {
            window.clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          setCountdownLeft(0);
          void beginActualRecording();
        } else {
          setCountdownLeft(rem);
        }
      }, 1000);
    } else {
      void beginActualRecording();
    }
  };

  const handleGallerySelect = (file: File) => {
    stopSoundPreview();
    stopCameraAndTimers();
    const objUrl = URL.createObjectURL(file);
    setRecordedBlob(file);
    setReviewUrl(objUrl);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '));
    }

    // Grab a frame for thumbnail
    const probe = document.createElement('video');
    probe.muted = true;
    probe.playsInline = true;
    probe.src = objUrl;
    probe.onloadeddata = () => {
      try {
        const c = document.createElement('canvas');
        c.width = probe.videoWidth || 720;
        c.height = probe.videoHeight || 1280;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(probe, 0, 0, c.width, c.height);
          capturedThumbRef.current = c.toDataURL('image/jpeg', 0.82);
        }
      } catch {
        // ignore
      }
    };
  };

  const handleRetake = () => {
    stopSoundPreview();
    if (reviewUrl) URL.revokeObjectURL(reviewUrl);
    setReviewUrl('');
    setRecordedBlob(null);
    setRecordElapsed(0);
    capturedThumbRef.current = '';
    void startCamera(facingMode);
  };

  const handleToggleSoundPreview = (id: string, url: string) => {
    const el = soundAudioRef.current;
    if (!el) return;
    if (previewingSoundId === id) {
      stopSoundPreview();
      return;
    }
    el.src = url;
    el.volume = 0.9;
    el.muted = false;
    el.play().catch(() => {});
    setPreviewingSoundId(id);
  };

  const handlePublishShort = async () => {
    if (publishing || !reviewUrl) return;
    setPublishing(true);
    stopSoundPreview();

    const id = `vibe-user-${Date.now()}`;
    let hasLocalBlob = false;
    if (recordedBlob) {
      await saveMediaBlob(`video_${id}`, recordedBlob);
      hasLocalBlob = true;
    }

    let hasLocalThumbBlob = false;
    let finalThumb = OFFICIAL_HD_THUMBNAILS[0].url;
    if (capturedThumbRef.current.startsWith('data:image/')) {
      finalThumb = capturedThumbRef.current;
      try {
        const res = await fetch(capturedThumbRef.current);
        const tBlob = await res.blob();
        await saveMediaBlob(`thumb_${id}`, tBlob);
        hasLocalThumbBlob = true;
      } catch {
        // ignore
      }
    }

    let hasLocalSoundBlob = false;
    if (localSoundFile) {
      await saveMediaBlob(`sound_${id}`, localSoundFile);
      hasLocalSoundBlob = true;
    }

    const dur = Math.max(
      3,
      Math.min(
        clipDurationSec,
        previewVideoRef.current?.duration && isFinite(previewVideoRef.current.duration)
          ? Math.round(previewVideoRef.current.duration)
          : recordElapsed || 15
      )
    );
    const mins = Math.floor(dur / 60);
    const secs = dur % 60;

    const newItem: VideoItem = {
      id,
      title: title.trim() || `New Short Vibe 🔥`,
      description: `Published in PlayVibe 9:16 Short Studio (${speed}x · ${activeEffect}).`,
      videoUrl: reviewUrl,
      hasLocalBlob,
      thumbnailUrl: finalThumb,
      hasLocalThumbBlob,
      durationSec: dur,
      durationLabel: `${mins}:${secs.toString().padStart(2, '0')}`,
      type: 'short',
      isShort: true,
      mood,
      audioTitle: selectedSoundTitle || `Original Sound — ${user?.name || 'Creator'}`,
      shortSoundTitle: selectedSoundTitle || `Original Sound — ${user?.name || 'Creator'}`,
      shortSoundUrl: selectedSoundUrl || undefined,
      hasLocalSoundBlob,
      clipDurationSec,
      category: 'Entertainment 🎭',
      language: 'English',
      channelId: user?.id || 'ch-playvibe-studio',
      channelName: user?.name || 'PlayVibe Studio',
      channelHandle: user?.handle || 'playvibestudio',
      channelAvatar: user?.avatar || PLAYVIBE_COMPANY_LOGO_SVG,
      channelVerified: Boolean(user?.verified),
      ownerEmail: user?.email,
      visibility: 'Public 🌐',
      views: 1,
      likes: 0,
      dislikes: 0,
      fires: 0,
      publishedAt: 'Just now',
      hashtags: ['#PlayVibe', '#Vibes', '#Short'],
      tags: ['playvibe', 'vibes', 'short'],
      isAIGenerated: false,
      isUserUpload: true,
    };

    setPublishing(false);
    onPublish(newItem);
    onClose();
  };

  // Apply speed on review preview video
  useEffect(() => {
    if (previewVideoRef.current && reviewUrl) {
      previewVideoRef.current.playbackRate = speed;
    }
  }, [reviewUrl, speed]);

  const progressPct = isRecording ? Math.min(100, (recordElapsed / clipDurationSec) * 100) : 0;

  return (
    <div className="flex-1 flex flex-col bg-black text-white overflow-hidden select-none">
      {/* Hidden Inputs & Sound Preview Audio */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleGallerySelect(f);
        }}
      />
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="video/*"
        capture={facingMode === 'user' ? 'user' : 'environment'}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleGallerySelect(f);
        }}
      />
      <video
        ref={soundAudioRef}
        className="hidden"
        playsInline
        webkit-playsinline="true"
        onEnded={() => setPreviewingSoundId(null)}
      />

      {/* REVIEW & INSTANT PUBLISH SCREEN (after recording or picking from Add 🖼️) */}
      {reviewUrl ? (
        <div className="relative flex-1 flex flex-col items-center justify-center bg-black overflow-hidden">
          <div className="relative w-full max-w-[440px] h-full flex flex-col overflow-hidden bg-black">
            <video
              ref={previewVideoRef}
              src={reviewUrl}
              autoPlay
              loop
              playsInline
              webkit-playsinline="true"
              className="w-full h-full object-cover"
              style={{ filter: combinedFilterCss }}
            />

            {activeEffect === 'Neon Glow' && (
              <div className="pointer-events-none absolute inset-0 ring-4 ring-inset ring-[#00E5FF]/55 shadow-[inset_0_0_50px_rgba(0,229,255,0.35)]" />
            )}
            {activeEffect === 'Sparkles ✨' && (
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_25%,rgba(255,255,255,0.35)_0,transparent_14%),radial-gradient(circle_at_80%_20%,rgba(0,229,255,0.4)_0,transparent_16%),radial-gradient(circle_at_70%_75%,rgba(255,255,255,0.28)_0,transparent_12%)]" />
            )}

            {/* Top bar */}
            <div className="absolute inset-x-0 top-0 p-3.5 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent">
              <button
                type="button"
                onClick={handleRetake}
                className="h-9 px-3.5 rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-xs font-extrabold text-white inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retake</span>
              </button>
              <span className="px-3 py-1 rounded-full bg-black/55 backdrop-blur-md border border-[#00E5FF]/50 text-[11px] font-extrabold text-[#00E5FF]">
                {speed}x · {activeEffect}
              </span>
              <button
                type="button"
                onClick={() => {
                  stopCameraAndTimers();
                  onClose();
                }}
                className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/20 flex items-center justify-center text-white"
                aria-label="Close Short Studio"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Clean White Publish Card at Bottom */}
            <div className="absolute inset-x-3 bottom-3 rounded-3xl bg-[#FFFFFF] border border-[#E2E8F0] p-4 text-[#0F172A] space-y-3 shadow-2xl">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={100}
                placeholder="Caption your Short Vibe 🔥 (optional)..."
                className="w-full h-10 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-3 text-xs font-bold text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:border-[#00E5FF]"
              />

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(['DJ Beat 💃', 'Magic ✨', 'Comedy 😂', 'Romantic ❤️', 'Sad 💔'] as Exclude<VibeMood, 'All'>[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMood(m)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 border transition-colors ${
                      mood === m
                        ? 'bg-[#090D16] border-[#00E5FF] text-[#00E5FF]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={publishing}
                onClick={() => void handlePublishShort()}
                className="w-full h-12 rounded-xl pv-fire-grad text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md disabled:opacity-60"
              >
                <Rocket className="w-4 h-4" />
                <span>{publishing ? 'Publishing to Vibes...' : 'Publish Short 🚀'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* 9:16 FULL-SCREEN CAMERA STUDIO */
        <div className="relative flex-1 flex items-center justify-center bg-black overflow-hidden">
          <div className="relative w-full max-w-[440px] h-full overflow-hidden bg-black">
            {/* Live Camera / Studio Video */}
            <video
              ref={liveVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-cover ${
                facingMode === 'user' && !studioModeActive ? '-scale-x-100' : ''
              }`}
              style={{ filter: combinedFilterCss }}
            />

            {/* Optional Live Effects Overlays */}
            {activeEffect === 'Neon Glow' && (
              <div className="pointer-events-none absolute inset-0 ring-4 ring-inset ring-[#00E5FF]/60 shadow-[inset_0_0_60px_rgba(0,229,255,0.35)]" />
            )}
            {activeEffect === 'Sparkles ✨' && (
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_25%,rgba(255,255,255,0.4)_0,transparent_12%),radial-gradient(circle_at_80%_20%,rgba(0,229,255,0.45)_0,transparent_14%),radial-gradient(circle_at_70%_75%,rgba(255,255,255,0.3)_0,transparent_11%)]" />
            )}

            {/* Hybrid Direct Phone Camera Launcher when getUserMedia is blocked by preview iframe */}
            {studioModeActive && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-8 text-center pointer-events-none">
                <div className="pointer-events-auto rounded-3xl bg-black/65 backdrop-blur-md border border-[#00E5FF]/50 p-5 space-y-3 shadow-2xl max-w-[270px]">
                  <p className="text-xs font-bold text-slate-200">
                    Camera preview is restricted in iframe mode. Launch your phone camera directly:
                  </p>
                  <button
                    type="button"
                    onClick={() => nativeCameraInputRef.current?.click()}
                    className="w-full h-11 px-4 rounded-2xl bg-[#00E5FF] hover:bg-[#00BAE5] text-[#090D16] text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-transform"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Open Phone Camera 📷</span>
                  </button>
                </div>
              </div>
            )}

            {/* Top/Bottom Contrast Scrims */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/70 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 to-transparent" />

            {/* Top Recording Progress Bar */}
            <div className="absolute inset-x-3 top-2 z-30 h-1.5 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full pv-fire-grad transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* TOP BAR: Close (✕), Center Add Sound 🎵, Top-Right Effects (✨) */}
            <div className="relative z-20 flex items-center justify-between gap-2 px-3.5 pt-5">
              <button
                type="button"
                onClick={() => {
                  stopCameraAndTimers();
                  stopSoundPreview();
                  onClose();
                }}
                className="w-10 h-10 rounded-full bg-black/45 backdrop-blur-md border border-white/15 flex items-center justify-center text-white hover:bg-black/65"
                aria-label="Close Short Camera"
              >
                <X className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setSoundDrawerOpen((v) => !v);
                  setEffectsBarOpen(false);
                }}
                className="h-9 max-w-[200px] px-3.5 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-xs font-extrabold text-white inline-flex items-center gap-1.5 shadow-lg hover:border-[#00E5FF]"
              >
                <Music2 className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
                <span className="truncate">
                  {selectedSoundTitle ? selectedSoundTitle : 'Add Sound 🎵'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEffectsBarOpen((v) => !v);
                  setSoundDrawerOpen(false);
                }}
                className={`h-10 px-3 rounded-full backdrop-blur-md border text-xs font-extrabold inline-flex items-center gap-1 ${
                  effectsBarOpen || activeEffect !== 'Normal'
                    ? 'bg-[#00E5FF] border-[#00E5FF] text-[#090D16]'
                    : 'bg-black/45 border-white/15 text-white'
                }`}
                aria-label="Effects"
              >
                <Sparkles className="w-4 h-4" />
                <span className="text-[11px]">Effects</span>
              </button>
            </div>

            {/* Effects Tray */}
            {effectsBarOpen && (
              <div className="relative z-30 mx-3 mt-2.5 p-2 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {EFFECT_PRESETS.map((eff) => (
                  <button
                    key={eff}
                    type="button"
                    onClick={() => setActiveEffect(eff)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold shrink-0 border transition-colors ${
                      activeEffect === eff
                        ? 'bg-[#00E5FF] border-[#00E5FF] text-[#090D16]'
                        : 'bg-white/10 border-white/15 text-white'
                    }`}
                  >
                    {eff}
                  </button>
                ))}
              </div>
            )}

            {/* Timer Countdown Overlay */}
            {countdownLeft > 0 && (
              <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/35 pointer-events-none">
                <span className="text-7xl font-black text-white drop-shadow-[0_4px_24px_rgba(0,229,255,0.85)] animate-ping">
                  {countdownLeft}
                </span>
              </div>
            )}

            {/* RIGHT-SIDE VERTICAL TOOLS: Flip, Timer, Duration (15s/60s), Filters, Speed (1x/2x ⚡), Retouch */}
            <div className="absolute right-3 top-20 z-20 flex flex-col items-center gap-3">
              {/* Flip 🔄 */}
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === 'user' ? 'environment' : 'user';
                  setFacingMode(next);
                  void startCamera(next);
                }}
                className="flex flex-col items-center gap-0.5 text-white group"
                aria-label="Flip Camera"
              >
                <span className="w-10 h-10 rounded-full bg-black/45 backdrop-blur-md border border-white/20 flex items-center justify-center group-hover:border-[#00E5FF]">
                  <RefreshCw className="w-4 h-4" />
                </span>
                <span className="text-[10px] font-bold drop-shadow">Flip</span>
              </button>

              {/* Timer ⏱️ */}
              <button
                type="button"
                onClick={() => setTimerSec((prev) => (prev === 0 ? 3 : prev === 3 ? 10 : 0))}
                className="flex flex-col items-center gap-0.5 text-white"
                aria-label="Timer"
              >
                <span
                  className={`w-10 h-10 rounded-full backdrop-blur-md border flex items-center justify-center ${
                    timerSec > 0 ? 'bg-[#00E5FF] border-[#00E5FF] text-[#090D16]' : 'bg-black/45 border-white/20 text-white'
                  }`}
                >
                  <Timer className="w-4 h-4" />
                </span>
                <span className="text-[10px] font-bold drop-shadow">
                  {timerSec === 0 ? 'Timer' : `${timerSec}s`}
                </span>
              </button>

              {/* Duration 15s / 30s / 60s */}
              <button
                type="button"
                onClick={() =>
                  setClipDurationSec((d) => (d === 15 ? 30 : d === 30 ? 60 : 15))
                }
                className="flex flex-col items-center gap-0.5 text-white"
                aria-label="Duration 15s, 30s, or 60s"
              >
                <span className="w-10 h-10 rounded-full bg-black/45 backdrop-blur-md border border-white/20 hover:border-[#00E5FF] flex items-center justify-center text-[11px] font-extrabold text-[#00E5FF]">
                  {clipDurationSec}s
                </span>
                <span className="text-[10px] font-bold drop-shadow">Length</span>
              </button>

              {/* Filters ✨ */}
              <button
                type="button"
                onClick={() => setFilterBarOpen((v) => !v)}
                className="flex flex-col items-center gap-0.5 text-white"
                aria-label="Filters"
              >
                <span
                  className={`w-10 h-10 rounded-full backdrop-blur-md border flex items-center justify-center ${
                    activeFilter !== 'normal' || filterBarOpen
                      ? 'bg-[#00E5FF] border-[#00E5FF] text-[#090D16]'
                      : 'bg-black/45 border-white/20 text-white'
                  }`}
                >
                  <Wand2 className="w-4 h-4" />
                </span>
                <span className="text-[10px] font-bold drop-shadow">Filters</span>
              </button>

              {/* Speed 1x / 2x ⚡ */}
              <button
                type="button"
                onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 0.5 : 1))}
                className="flex flex-col items-center gap-0.5 text-white"
                aria-label="Speed"
              >
                <span
                  className={`w-10 h-10 rounded-full backdrop-blur-md border flex items-center justify-center text-[11px] font-extrabold ${
                    speed !== 1 ? 'bg-amber-400 border-amber-200 text-[#090D16]' : 'bg-black/45 border-white/20 text-white'
                  }`}
                >
                  {speed === 2 ? '2x⚡' : `${speed}x`}
                </span>
                <span className="text-[10px] font-bold drop-shadow">Speed</span>
              </button>

              {/* Retouch 👤 */}
              <button
                type="button"
                onClick={() => setRetouchOn((r) => !r)}
                className="flex flex-col items-center gap-0.5 text-white"
                aria-label="Retouch"
              >
                <span
                  className={`w-10 h-10 rounded-full backdrop-blur-md border flex items-center justify-center ${
                    retouchOn ? 'bg-pink-500 border-pink-300 text-white' : 'bg-black/45 border-white/20 text-white'
                  }`}
                >
                  <UserCheck className="w-4 h-4" />
                </span>
                <span className="text-[10px] font-bold drop-shadow">Retouch</span>
              </button>
            </div>

            {/* Optional Expanded Filter Labels Bar */}
            {filterBarOpen && (
              <div className="absolute inset-x-3 bottom-28 z-30 p-2 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 flex items-center justify-around gap-1.5">
                {FILTER_PRESETS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFilter(f.id)}
                    className={`flex flex-col items-center gap-1 px-2 py-1 rounded-xl ${
                      activeFilter === f.id ? 'bg-white/15 ring-1 ring-[#00E5FF]' : ''
                    }`}
                  >
                    <span
                      className="w-7 h-7 rounded-full border border-white/60"
                      style={{ background: f.swatch }}
                    />
                    <span className="text-[10px] font-bold text-white">{f.label}</span>
                  </button>
                ))}
              </div>
            )}

            {/* BOTTOM BAR: Bottom-Left Add (🖼️), Center Circular Record (⏺️), Right Quick Filter Circles */}
            <div className="absolute inset-x-0 bottom-4 z-20 px-5 flex items-center justify-between">
              {/* Bottom-left: Add (🖼️) gallery picker */}
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex flex-col items-center gap-1 text-white"
              >
                <span className="w-11 h-11 rounded-xl bg-black/55 backdrop-blur-md border-2 border-white/75 flex items-center justify-center shadow-lg hover:border-[#00E5FF]">
                  <ImagePlus className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-extrabold drop-shadow">Add</span>
              </button>

              {/* Center: Circular Record (⏺️) shutter button */}
              <div className="flex flex-col items-center gap-1.5">
                {isRecording && (
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-extrabold font-mono-tabular shadow flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatTimeSec(recordElapsed)} / {clipDurationSec}s
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleRecordPress}
                  aria-label={isRecording ? 'Stop recording' : 'Start recording'}
                  className="relative w-[78px] h-[78px] rounded-full flex items-center justify-center shadow-2xl active:scale-95 transition-transform"
                >
                  <svg
                    className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
                    viewBox="0 0 78 78"
                  >
                    <circle
                      cx="39"
                      cy="39"
                      r="35"
                      fill="none"
                      stroke="rgba(255,255,255,0.85)"
                      strokeWidth="4"
                    />
                    {isRecording && (
                      <circle
                        cx="39"
                        cy="39"
                        r="35"
                        fill="none"
                        stroke="#00E5FF"
                        strokeWidth="4"
                        strokeLinecap="round"
                        strokeDasharray={2 * Math.PI * 35}
                        strokeDashoffset={2 * Math.PI * 35 * (1 - progressPct / 100)}
                        className="transition-[stroke-dashoffset] duration-200"
                      />
                    )}
                  </svg>
                  {isRecording ? (
                    <span className="w-7 h-7 rounded-md bg-rose-600 animate-pulse flex items-center justify-center">
                      <Square className="w-3.5 h-3.5 fill-white text-white" />
                    </span>
                  ) : (
                    <span className="w-[58px] h-[58px] rounded-full bg-rose-600 flex items-center justify-center" />
                  )}
                </button>
              </div>

              {/* Right-side: Quick Filter Circles */}
              <div className="flex flex-col items-center gap-1">
                <div className="flex items-center -space-x-1.5">
                  {FILTER_PRESETS.slice(0, 4).map((f) => {
                    const selected = activeFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setActiveFilter(f.id)}
                        title={`Filter: ${f.label}`}
                        aria-label={`Quick filter ${f.label}`}
                        className={`w-8 h-8 rounded-full border-2 transition-transform ${
                          selected ? 'border-[#00E5FF] scale-110 z-10' : 'border-white/80'
                        }`}
                        style={{ background: f.swatch }}
                      />
                    );
                  })}
                </div>
                <span className="text-[11px] font-extrabold text-white drop-shadow">Filters</span>
              </div>
            </div>

            {/* Add Sound 🎵 Slide-up Drawer */}
            {soundDrawerOpen && (
              <div
                className="absolute inset-0 z-40 bg-black/55 flex items-end"
                onClick={() => setSoundDrawerOpen(false)}
              >
                <div
                  className="w-full max-h-[70%] rounded-t-3xl bg-[#FFFFFF] text-[#0F172A] p-4 space-y-3 overflow-y-auto"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold flex items-center gap-1.5">
                      <Music2 className="w-4 h-4 text-[#0284C7]" />
                      <span>Add Sound 🎵</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setSoundDrawerOpen(false)}
                      className="w-8 h-8 rounded-full hover:bg-slate-100 flex items-center justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    {(['trending', 'saved', 'phone'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setSoundTab(tab)}
                        className={`py-1.5 rounded-lg text-[11px] font-extrabold ${
                          soundTab === tab ? 'bg-[#090D16] text-[#00E5FF]' : 'text-[#475569]'
                        }`}
                      >
                        {tab === 'trending' ? 'Trending 🔥' : tab === 'saved' ? 'Saved 💾' : 'Phone 📁'}
                      </button>
                    ))}
                  </div>

                  {soundTab === 'trending' && (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {TRENDING_SOUNDS.map((snd) => {
                        const isSel = selectedSoundTitle === snd.title;
                        const isPlay = previewingSoundId === snd.id;
                        return (
                          <div
                            key={snd.id}
                            className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border ${
                              isSel ? 'bg-cyan-50 border-[#00E5FF]' : 'bg-[#FFFFFF] border-[#E2E8F0]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleSoundPreview(snd.id, snd.url)}
                              className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-[#0284C7] shrink-0"
                            >
                              {isPlay ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold truncate">{snd.title}</p>
                              <p className="text-[10px] text-[#475569]">
                                {snd.creator} · {snd.durationLabel}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSoundTitle(snd.title);
                                setSelectedSoundUrl(snd.url);
                                setLocalSoundFile(null);
                                stopSoundPreview();
                                setSoundDrawerOpen(false);
                              }}
                              className="px-3 py-1 rounded-full bg-[#090D16] text-[#00E5FF] text-[11px] font-extrabold shrink-0 inline-flex items-center gap-1"
                            >
                              {isSel && <Check className="w-3 h-3" />}
                              <span>{isSel ? 'Selected' : 'Use'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {soundTab === 'saved' && (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {savedSoundsList.length === 0 ? (
                        <p className="text-xs text-[#475569] text-center py-6">No saved Vibe tracks yet.</p>
                      ) : (
                        savedSoundsList.map((snd) => (
                          <div
                            key={snd.id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#FFFFFF] border border-[#E2E8F0]"
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleSoundPreview(snd.id, snd.url)}
                              className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-[#0284C7] shrink-0"
                            >
                              {previewingSoundId === snd.id ? (
                                <Pause className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold truncate">{snd.title}</p>
                              <p className="text-[10px] text-[#475569]">
                                {snd.creator} · {snd.durationLabel}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSoundTitle(snd.title);
                                setSelectedSoundUrl(snd.url);
                                setLocalSoundFile(null);
                                stopSoundPreview();
                                setSoundDrawerOpen(false);
                              }}
                              className="px-3 py-1 rounded-full bg-[#090D16] text-[#00E5FF] text-[11px] font-extrabold shrink-0"
                            >
                              Use
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {soundTab === 'phone' && (
                    <div>
                      <input
                        ref={phoneAudioInputRef}
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            setLocalSoundFile(f);
                            setSelectedSoundTitle(f.name.replace(/\.[^/.]+$/, ''));
                            setSelectedSoundUrl(URL.createObjectURL(f));
                            setSoundDrawerOpen(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => phoneAudioInputRef.current?.click()}
                        className="w-full p-4 rounded-2xl border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-center space-y-1"
                      >
                        <FolderHeart className="w-6 h-6 mx-auto text-[#0284C7]" />
                        <p className="text-xs font-bold text-[#0F172A]">
                          {localSoundFile ? localSoundFile.name : 'Pick Song / MP3 from Phone Storage'}
                        </p>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Horizontal Mode Switcher (when in live camera preview) */}
      {!reviewUrl && bottomModeBar}
    </div>
  );
};
