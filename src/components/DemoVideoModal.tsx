import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Volume2,
  VolumeX,
  LogIn,
  Check,
  CheckCircle2,
  Compass,
  ArrowRight,
  Plus,
  Download,
  Printer,
  Upload,
  Mail,
  Lock,
  KeyRound,
  Shield,
  MousePointer2,
  Search,
  Bot,
  Paperclip,
  Users,
  SlidersHorizontal
} from 'lucide-react';
import { DEMO_SCENES, TOTAL_DURATION, type LangCode } from './demoVideoScenes';

const formatTime = (sec: number) => {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const typeSlice = (text: string, progress: number, start: number, end: number) => {
  if (progress <= start) return '';
  if (progress >= end) return text;
  const ratio = (progress - start) / Math.max(0.001, end - start);
  return text.slice(0, Math.max(1, Math.round(text.length * ratio)));
};

interface CursorKeyframe {
  at: number;
  x: number;
  y: number;
  click?: boolean;
}

const getCursorState = (progress: number, keyframes: CursorKeyframe[]) => {
  if (!keyframes.length) return { x: 50, y: 50, clicking: false };
  let prev = keyframes[0];
  let next = keyframes[keyframes.length - 1];
  for (let i = 0; i < keyframes.length; i++) {
    if (keyframes[i].at <= progress) prev = keyframes[i];
    if (keyframes[i].at >= progress) {
      next = keyframes[i];
      break;
    }
  }
  const span = Math.max(0.001, next.at - prev.at);
  const rawT = prev === next ? 1 : (progress - prev.at) / span;
  const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
  const x = prev.x + (next.x - prev.x) * t;
  const y = prev.y + (next.y - prev.y) * t;
  const clicking = keyframes.some((k) => k.click && progress >= k.at && progress <= k.at + 0.055);
  return { x, y, clicking };
};

const AnimatedCursor: React.FC<{ progress: number; keyframes: CursorKeyframe[] }> = ({ progress, keyframes }) => {
  const { x, y, clicking } = getCursorState(progress, keyframes);
  return (
    <div
      className="pointer-events-none absolute z-30"
      style={{
        left: `${x}%`,
        top: `${y}%`,
        transform: 'translate(-4px, -4px)'
      }}
    >
      {clicking && (
        <span className="absolute -left-2 -top-2 w-8 h-8 rounded-full border-2 border-amber-400 bg-amber-300/35 animate-ping" />
      )}
      <div
        className={`relative transition-transform duration-100 ${clicking ? 'scale-90' : 'scale-100'}`}
        style={{ filter: 'drop-shadow(0 3px 5px rgba(0,0,0,0.45))' }}
      >
        <MousePointer2 size={21} className="fill-white text-slate-950 stroke-[2]" />
      </div>
    </div>
  );
};

interface ScreenShellProps {
  title: string;
  stepBadge: string;
  children: React.ReactNode;
}

const ScreenShell: React.FC<ScreenShellProps> = ({ title, stepBadge, children }) => (
  <div className="relative w-full max-w-[650px] aspect-[16/9.6] bg-slate-50 rounded-xl shadow-2xl border border-white/25 overflow-hidden text-slate-900 select-none">
    <div className="h-7 bg-[#0b1f35] text-sky-200 text-[10px] px-3 flex items-center justify-between font-mono">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="w-2 h-2 rounded-full bg-rose-400 shrink-0" />
        <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
        <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
        <span className="ml-2 font-bold text-white truncate">{title}</span>
      </div>
      <span className="text-amber-300 font-bold shrink-0 ml-2">{stepBadge}</span>
    </div>
    <div className="relative h-[calc(100%-1.75rem)] w-full overflow-hidden">{children}</div>
  </div>
);

interface DemoVideoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartQuickTour?: () => void;
}

export default function DemoVideoModal({ isOpen, onClose, onStartQuickTour }: DemoVideoModalProps) {
  const { i18n } = useTranslation();
  const initialLang: LangCode = useMemo(() => {
    const code = (i18n.language || 'en').toLowerCase();
    if (code.startsWith('hi')) return 'hi';
    if (code.startsWith('gu')) return 'gu';
    return 'en';
  }, [i18n.language]);

  const [lang, setLang] = useState<LangCode>(initialLang);
  const [elapsed, setElapsed] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5 | 2>(1);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const lastSpokenSceneRef = useRef<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLang(initialLang);
      setElapsed(0);
      setIsPlaying(true);
      lastSpokenSceneRef.current = null;
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      lastSpokenSceneRef.current = null;
    }
  }, [isOpen, initialLang]);

  const sceneMeta = useMemo(() => {
    let cursor = 0;
    for (let i = 0; i < DEMO_SCENES.length; i++) {
      const s = DEMO_SCENES[i];
      if (elapsed < cursor + s.durationSec || i === DEMO_SCENES.length - 1) {
        const localTime = Math.max(0, Math.min(s.durationSec, elapsed - cursor));
        const progress = s.durationSec > 0 ? localTime / s.durationSec : 0;
        let activeStep = s.steps[0];
        for (const st of s.steps) {
          if (progress >= st.at) activeStep = st;
        }
        return { index: i, scene: s, startSec: cursor, localTime, progress, activeStep };
      }
      cursor += s.durationSec;
    }
    return { index: 0, scene: DEMO_SCENES[0], startSec: 0, localTime: 0, progress: 0, activeStep: DEMO_SCENES[0].steps[0] };
  }, [elapsed]);

  const isEnded = elapsed >= TOTAL_DURATION - 0.05;

  useEffect(() => {
    if (!isOpen || !isPlaying || isEnded) return;
    let last = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000) * speed;
      last = now;
      setElapsed((prev) => {
        const next = prev + dt;
        if (next >= TOTAL_DURATION) {
          setIsPlaying(false);
          return TOTAL_DURATION;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, isPlaying, isEnded, speed]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!isOpen || !voiceEnabled || !isPlaying || isEnded) {
      window.speechSynthesis.cancel();
      return;
    }
    const key = `${sceneMeta.scene.id}_${lang}`;
    if (lastSpokenSceneRef.current === key) return;
    lastSpokenSceneRef.current = key;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(sceneMeta.scene.narration[lang]);
    utter.lang = lang === 'hi' ? 'hi-IN' : lang === 'gu' ? 'gu-IN' : 'en-IN';
    utter.rate = speed >= 1.5 ? 1.25 : speed === 1.25 ? 1.12 : 1;
    window.speechSynthesis.speak(utter);
  }, [isOpen, voiceEnabled, isPlaying, isEnded, sceneMeta.scene, lang, speed]);

  const jumpToScene = useCallback((idx: number) => {
    const safeIdx = Math.max(0, Math.min(DEMO_SCENES.length - 1, idx));
    let start = 0;
    for (let i = 0; i < safeIdx; i++) start += DEMO_SCENES[i].durationSec;
    lastSpokenSceneRef.current = null;
    setElapsed(start);
    setIsPlaying(true);
  }, []);

  const togglePlay = useCallback(() => {
    if (isEnded) {
      lastSpokenSceneRef.current = null;
      setElapsed(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((p) => !p);
    }
  }, [isEnded]);

  const handleClose = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        jumpToScene(sceneMeta.index + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpToScene(sceneMeta.index - 1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, handleClose, togglePlay, jumpToScene, sceneMeta.index]);

  if (!isOpen) return null;

  const p = sceneMeta.progress;
  const activeStepCopy = sceneMeta.activeStep.copy[lang];

  const renderPracticalScreen = () => {
    switch (sceneMeta.scene.id) {
      case 'login': {
        const showForm = p >= 0.25 && p < 0.8;
        const loggedIn = p >= 0.8;
        const typedEmail = typeSlice('munaf@shreetraders.com', p, 0.32, 0.52);
        const typedPass = typeSlice('••••••••', p, 0.58, 0.69);
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 30, y: 30 },
          { at: 0.16, x: 56, y: 84, click: true },
          { at: 0.31, x: 56, y: 40, click: true },
          { at: 0.56, x: 56, y: 60, click: true },
          { at: 0.74, x: 56, y: 78, click: true },
          { at: 0.92, x: 50, y: 50 }
        ];
        return (
          <ScreenShell title="Smart Accounting · Login" stepBadge={activeStepCopy.stepBadge}>
            <div className="h-full w-full flex items-center justify-center p-3 bg-gradient-to-br from-slate-100 to-blue-50">
              {!loggedIn ? (
                <div className="w-full max-w-[540px] h-full bg-white rounded-xl shadow-md border border-slate-200 overflow-hidden grid grid-cols-12">
                  <div className="col-span-5 bg-gradient-to-br from-[#0f2942] via-[#163d66] to-[#0b1f35] text-white p-4 flex flex-col justify-between">
                    <div>
                      <div className="w-8 h-8 rounded-lg bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center">GS</div>
                      <h3 className="text-sm font-extrabold mt-2 leading-tight">Smart Accounting</h3>
                      <p className="text-[10px] text-sky-200/85 mt-1">GST billing, inventory, vouchers, BRS, payroll &amp; AI.</p>
                    </div>
                    <div className="text-[9px] text-sky-200/75 space-y-1">
                      <div className="flex items-center gap-1"><CheckCircle2 size={10} className="text-emerald-300" /> Online &amp; Offline</div>
                      <div className="flex items-center gap-1"><CheckCircle2 size={10} className="text-emerald-300" /> Multi-Company</div>
                    </div>
                  </div>
                  <div className="col-span-7 p-4 flex flex-col justify-center">
                    {!showForm ? (
                      <div className="space-y-2">
                        <div className="text-xs font-extrabold text-[#0f2942] text-center mb-1">License Management Hub</div>
                        <div className="p-2 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between text-[10px]">
                          <div><div className="font-bold text-[#0f2942]">A. Continue in Demo Mode</div><div className="text-[9px] text-slate-500">1st &amp; 2nd date trial</div></div>
                          <ArrowRight size={12} className="text-slate-400" />
                        </div>
                        <div className="p-2 rounded-lg border border-amber-300 bg-amber-50 flex items-center justify-between text-[10px]">
                          <div><div className="font-bold text-amber-900">B. Activate New License</div><div className="text-[9px] text-amber-800/80">GS-XXXX Key</div></div>
                          <KeyRound size={12} className="text-amber-600" />
                        </div>
                        <div className="p-2 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between text-[10px]">
                          <div><div className="font-bold text-[#0f2942]">C. Reactivate Existing License</div><div className="text-[9px] text-slate-500">Authorized device</div></div>
                          <Shield size={12} className="text-slate-500" />
                        </div>
                        <div className="pt-1 text-center">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${p >= 0.14 && p < 0.25 ? 'bg-blue-100 text-blue-700 ring-2 ring-blue-400' : 'text-blue-600'}`}>
                            Already have an account? Sign In directly
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="text-xs font-extrabold text-[#0f2942] text-center">Sign In</div>
                        <div>
                          <label className="text-[9px] font-bold text-slate-600 uppercase">Email</label>
                          <div className={`mt-0.5 flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[10px] font-mono ${p >= 0.28 && p < 0.55 ? 'border-blue-600 bg-white ring-2 ring-blue-100' : 'border-slate-300 bg-slate-50'}`}>
                            <Mail size={11} className="text-slate-400 shrink-0" />
                            <span className="text-slate-900 font-semibold truncate">{typedEmail || <span className="text-slate-400">administrator@company.com</span>}</span>
                          </div>
                        </div>
                        <div>
                          <label className="text-[9px] font-bold text-slate-600 uppercase">Password</label>
                          <div className={`mt-0.5 flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[10px] font-mono ${p >= 0.55 && p < 0.72 ? 'border-blue-600 bg-white ring-2 ring-blue-100' : 'border-slate-300 bg-slate-50'}`}>
                            <Lock size={11} className="text-slate-400 shrink-0" />
                            <span className="text-slate-900 font-bold tracking-widest">{typedPass || <span className="text-slate-400 font-normal">••••••••</span>}</span>
                          </div>
                        </div>
                        <div className={`w-full py-1.5 rounded-lg text-center text-[10px] font-extrabold uppercase text-white flex items-center justify-center gap-1.5 ${p >= 0.72 ? 'bg-indigo-700 ring-2 ring-amber-300' : 'bg-gradient-to-r from-blue-600 to-indigo-600'}`}>
                          <LogIn size={11} /> Login
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="w-full h-full bg-white rounded-xl border border-emerald-200 flex flex-col items-center justify-center gap-3 p-4">
                  <div className="px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold flex items-center gap-2">
                    <CheckCircle2 size={15} className="text-emerald-600" /> Logged in successfully!
                  </div>
                  <div className="grid grid-cols-3 gap-2 w-full max-w-md text-center">
                    {['Companies', 'Vouchers', 'Inventory', 'Reports', 'Banking (BRS)', 'Settings'].map((m) => (
                      <div key={m} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-bold text-[#0f2942]">{m}</div>
                    ))}
                  </div>
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'create-company': {
        const showForm = p >= 0.19 && p < 0.8;
        const saved = p >= 0.8;
        const nameVal = typeSlice('Shree Traders Pvt Ltd', p, 0.26, 0.44);
        const gstinVal = typeSlice('24AABCS1429B1Z5', p, 0.52, 0.68);
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 35, y: 40 },
          { at: 0.15, x: 83, y: 14, click: true },
          { at: 0.25, x: 28, y: 32, click: true },
          { at: 0.5, x: 28, y: 60, click: true },
          { at: 0.74, x: 81, y: 86, click: true },
          { at: 0.92, x: 40, y: 45 }
        ];
        return (
          <ScreenShell title="Company Management" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3.5 h-full flex flex-col">
              {!showForm ? (
                <div className="space-y-3 h-full flex flex-col">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-extrabold text-[#0f2942]">Select Company</div>
                      <div className="text-[10px] text-slate-500">Multi-company books &amp; GST profiles</div>
                    </div>
                    <div className={`px-3 py-1.5 rounded-lg bg-[#0f2942] text-amber-300 text-[10px] font-bold flex items-center gap-1 ${p >= 0.13 && p < 0.19 ? 'ring-2 ring-amber-400' : ''}`}>
                      <Plus size={12} /> Create New Company
                    </div>
                  </div>
                  <div className="space-y-2 flex-1">
                    {saved && (
                      <div className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-400 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-extrabold text-[#0f2942] flex items-center gap-2">
                            Shree Traders Pvt Ltd
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-600 text-white uppercase">Active</span>
                          </div>
                          <div className="text-[10px] text-slate-600 font-mono">India · Gujarat · GSTIN: 24AABCS1429B1Z5 · FY 2026-27</div>
                        </div>
                        <CheckCircle2 size={17} className="text-emerald-600" />
                      </div>
                    )}
                    <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-[#0f2942]">Demo Enterprises</div>
                        <div className="text-[10px] text-slate-500 font-mono">India · Gujarat · FY 2026-27</div>
                      </div>
                      <span className="text-[10px] font-semibold text-slate-400">Open</span>
                    </div>
                  </div>
                  {saved && (
                    <div className="self-center px-3 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1.5">
                      <CheckCircle2 size={12} /> Company created &amp; set Active!
                    </div>
                  )}
                </div>
              ) : (
                <div className="h-full bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2 bg-[#0f2942] text-amber-300 text-[11px] font-extrabold uppercase flex justify-between">
                    <span>Create Company</span>
                    <span className="text-[9px] text-sky-200 font-normal">Esc · Back</span>
                  </div>
                  <div className="p-3.5 grid grid-cols-2 gap-2.5 text-[10px] flex-1">
                    <div>
                      <label className="font-bold text-slate-700 uppercase text-[9px]">Company Name *</label>
                      <div className={`mt-1 px-2 py-1.5 rounded border font-semibold ${p >= 0.24 && p < 0.46 ? 'border-[#0f2942] ring-2 ring-blue-100 bg-white' : 'border-slate-300 bg-slate-50'}`}>
                        {nameVal || <span className="text-slate-400">e.g. Munaf Traders</span>}
                      </div>
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 uppercase text-[9px]">Country *</label>
                      <div className="mt-1 px-2 py-1.5 rounded border border-slate-300 bg-slate-50 font-semibold">India (INR ₹)</div>
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 uppercase text-[9px]">GSTIN / Tax No.</label>
                      <div className={`mt-1 px-2 py-1.5 rounded border font-mono font-bold ${p >= 0.5 && p < 0.7 ? 'border-[#0f2942] ring-2 ring-blue-100 bg-white' : 'border-slate-300 bg-slate-50'}`}>
                        {gstinVal || <span className="text-slate-400 font-normal">24AABCS...</span>}
                      </div>
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 uppercase text-[9px]">State &amp; FY</label>
                      <div className="mt-1 px-2 py-1.5 rounded border border-slate-300 bg-slate-50 font-semibold">Gujarat · 01-04-2026</div>
                    </div>
                    <div className="col-span-2 flex flex-wrap items-center gap-2 pt-1">
                      {['Maintain Inventory', 'Enable GST', 'Batch-wise Details', 'Multi-Godown'].map((f) => (
                        <span key={f} className="flex items-center gap-1 text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded">
                          <Check size={10} /> {f}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex justify-end">
                    <div className={`px-3.5 py-1.5 rounded-lg bg-[#0f2942] text-amber-300 text-[10px] font-extrabold flex items-center gap-1.5 ${p >= 0.72 ? 'ring-2 ring-amber-400' : ''}`}>
                      <Check size={12} /> Create Company
                    </div>
                  </div>
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'gateway-dashboard': {
        const showDash = p >= 0.32;
        const showQuick = p >= 0.68;
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 40, y: 30 },
          { at: 0.28, x: 50, y: 74, click: true },
          { at: 0.65, x: 84, y: 15, click: true },
          { at: 0.9, x: 75, y: 40 }
        ];
        return (
          <ScreenShell title="Gateway & Live Dashboard" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full">
              {!showDash ? (
                <div className="h-full grid grid-cols-12 gap-3">
                  <div className="col-span-5 bg-white rounded-xl border border-slate-200 p-3 flex flex-col justify-between text-[10px]">
                    <div>
                      <div className="text-[9px] uppercase font-bold text-slate-400">Current Company</div>
                      <div className="text-xs font-extrabold text-[#0f2942] mt-0.5">Shree Traders Pvt Ltd</div>
                      <div className="text-[9px] font-mono text-slate-500 mt-0.5">FY 2026-27 · Last Entry: 01-Apr-2026</div>
                    </div>
                    <div className="text-[9px] bg-blue-50 border border-blue-200 rounded-lg p-2 text-blue-900">
                      Press shortcut key (C, V, B, P, S, N) to open screens instantly.
                    </div>
                  </div>
                  <div className="col-span-7 bg-white rounded-xl border border-[#0f2942]/20 overflow-hidden flex flex-col">
                    <div className="bg-[#0f2942] text-amber-300 px-3 py-1.5 text-[10px] font-extrabold text-center">Gateway of Smart Accounting</div>
                    <div className="p-2 text-[10px] space-y-1 font-semibold">
                      {[
                        ['C', 'Create Masters'],
                        ['V', 'Vouchers'],
                        ['N', 'Banking (BRS)'],
                        ['B', 'Balance Sheet'],
                        ['P', 'Profit & Loss A/c'],
                        ['O', 'Dashboard']
                      ].map(([k, lbl], i) => (
                        <div key={k} className={`flex justify-between px-2.5 py-1 rounded ${i === 5 && p >= 0.2 ? 'bg-amber-100 ring-1 ring-amber-400 text-[#0f2942] font-extrabold' : 'hover:bg-slate-50'}`}>
                          <span>{lbl}</span>
                          <kbd className="font-mono text-[#0f2942] font-bold">{k}</kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="h-full flex flex-col gap-2.5 relative">
                  <div className="flex items-center justify-between bg-white px-3 py-1.5 rounded-lg border border-slate-200">
                    <span className="text-[11px] font-extrabold text-[#0f2942]">Shree Traders Dashboard</span>
                    <div className="flex items-center gap-1.5 text-[9px] font-bold">
                      <span className="px-2 py-1 rounded bg-slate-100 text-slate-700 flex items-center gap-1"><Search size={10} /> Go To (Alt+G)</span>
                      <span className={`px-2 py-1 rounded bg-[#0f2942] text-amber-300 flex items-center gap-1 ${showQuick ? 'ring-2 ring-amber-400' : ''}`}>
                        <Plus size={10} /> Quick Entry
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-[10px] font-mono">
                    {[
                      ['Total Sales', '₹4,85,000', 'text-[#0f2942]'],
                      ['Net Profit', '₹1,24,500', 'text-emerald-700'],
                      ['Stock Value', '₹3,10,000', 'text-blue-700'],
                      ['Cash & Bank', '₹1,82,400', 'text-amber-700']
                    ].map(([lbl, val, cls]) => (
                      <div key={lbl} className="bg-white p-2 rounded-lg border border-slate-200">
                        <div className="text-[9px] font-sans text-slate-500 font-semibold">{lbl}</div>
                        <div className={`text-xs font-extrabold mt-0.5 ${cls}`}>{val}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex-1 bg-white rounded-lg border border-slate-200 p-2.5 flex items-end gap-2">
                    {[35, 50, 44, 66, 60, 82, 95].map((h, i) => (
                      <div key={i} className="flex-1 flex flex-col justify-end h-full">
                        <div className={`w-full rounded-t ${i === 6 ? 'bg-amber-400' : 'bg-[#0f2942]'}`} style={{ height: `${h}%` }} />
                      </div>
                    ))}
                  </div>
                  {showQuick && (
                    <div className="absolute right-1 top-9 w-44 bg-white rounded-lg shadow-xl border border-slate-200 p-1.5 text-[9px] font-bold space-y-1 z-20">
                      {['New Sale Bill', 'Record Purchase', 'Receive Money', 'Pay Money', 'Add Party / Item'].map((q) => (
                        <div key={q} className="px-2 py-1 rounded bg-slate-50 text-[#0f2942]">{q}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'masters': {
        const showForm = p >= 0.25 && p < 0.62;
        const showCost = p >= 0.62;
        const nameVal = typeSlice('Ramesh Traders', p, 0.3, 0.48);
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 40, y: 35 },
          { at: 0.22, x: 83, y: 15, click: true },
          { at: 0.32, x: 30, y: 36, click: true },
          { at: 0.56, x: 80, y: 80, click: true },
          { at: 0.66, x: 56, y: 15, click: true },
          { at: 0.9, x: 50, y: 50 }
        ];
        return (
          <ScreenShell title="Masters · Groups, Ledgers & Cost Centres" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="flex gap-1 bg-[#0f2942] p-1 rounded-lg text-[9px] font-bold">
                  <span className={`px-2 py-1 rounded ${!showCost ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}>Ledgers</span>
                  <span className="px-2 py-1 rounded text-sky-100">Account Groups</span>
                  <span className={`px-2 py-1 rounded ${showCost ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}>Cost Centres</span>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-[#0f2942] text-amber-300 text-[9px] font-bold flex items-center gap-1">
                  <Plus size={10} /> Create Ledger
                </span>
              </div>

              {showForm ? (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 flex flex-col justify-between text-[10px]">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[9px] font-bold text-slate-500 uppercase">Ledger Name *</label>
                      <div className="mt-0.5 px-2 py-1.5 rounded border border-[#0f2942] ring-2 ring-blue-100 font-bold">{nameVal || 'R...'}</div>
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-500 uppercase">Under Group</label>
                      <div className="mt-0.5 px-2 py-1.5 rounded border border-slate-300 bg-slate-50 font-semibold">Sundry Debtors</div>
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-500 uppercase">GSTIN</label>
                      <div className="mt-0.5 px-2 py-1.5 rounded border border-slate-300 bg-slate-50 font-mono font-bold">24AABCR1234F1Z5</div>
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-500 uppercase">Opening Balance</label>
                      <div className="mt-0.5 px-2 py-1.5 rounded border border-slate-300 bg-slate-50 font-mono font-bold">₹42,000 Dr</div>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <span className="px-3 py-1 rounded-lg bg-[#0f2942] text-amber-300 text-[10px] font-bold flex items-center gap-1">
                      <Check size={11} /> Save Ledger
                    </span>
                  </div>
                </div>
              ) : showCost ? (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 space-y-2 text-[10px]">
                  <div className="font-extrabold text-[#0f2942] text-xs">Cost Centres &amp; Branch Tracking</div>
                  {[
                    ['Head Office (Surat)', 'Expenses: ₹1,15,000', 'Profit: ₹84,000'],
                    ['Ahmedabad Branch', 'Expenses: ₹68,000', 'Profit: ₹40,500'],
                    ['Marketing Team', 'Budget: ₹50,000', 'Actual: ₹46,000']
                  ].map(([name, col1, col2]) => (
                    <div key={name} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between font-mono">
                      <span className="font-sans font-bold text-[#0f2942]">{name}</span>
                      <span className="text-slate-600">{col1}</span>
                      <span className="text-emerald-700 font-bold">{col2}</span>
                    </div>
                  ))}
                  {p >= 0.84 && (
                    <div className="mt-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold inline-flex items-center gap-1">
                      <CheckCircle2 size={11} /> All Masters saved &amp; linked!
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 overflow-hidden text-[10px]">
                  <div className="grid grid-cols-12 bg-[#0f2942] text-amber-300 px-3 py-1.5 text-[9px] font-bold uppercase">
                    <span className="col-span-5">Ledger Name</span>
                    <span className="col-span-4">Group</span>
                    <span className="col-span-3 text-right">Opening Bal.</span>
                  </div>
                  {[
                    ['HDFC Bank A/c', 'Bank Accounts', '₹1,45,000 Dr'],
                    ['Sales Accounts', 'Sales Accounts', '₹0'],
                    ['Apex Pharma', 'Sundry Creditors', '₹28,500 Cr']
                  ].map(([n, g, b]) => (
                    <div key={n} className="grid grid-cols-12 px-3 py-2 border-b border-slate-100 font-mono items-center">
                      <span className="col-span-5 font-sans font-bold text-[#0f2942]">{n}</span>
                      <span className="col-span-4 font-sans text-slate-600">{g}</span>
                      <span className="col-span-3 text-right font-bold">{b}</span>
                    </div>
                  ))}
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'inventory': {
        const showModal = p >= 0.18 && p < 0.8;
        const saved = p >= 0.8;
        const itemName = typeSlice('Crocin Advance', p, 0.25, 0.42);
        const batchVal = typeSlice('CR-101', p, 0.52, 0.62);
        const qtyVal = typeSlice('500', p, 0.65, 0.72);
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 40, y: 40 },
          { at: 0.15, x: 84, y: 15, click: true },
          { at: 0.24, x: 28, y: 30, click: true },
          { at: 0.5, x: 28, y: 58, click: true },
          { at: 0.75, x: 80, y: 86, click: true },
          { at: 0.92, x: 50, y: 45 }
        ];
        return (
          <ScreenShell title="Inventory, Godowns & Batches" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3.5 h-full">
              {!showModal ? (
                <div className="space-y-2.5 h-full flex flex-col">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-extrabold text-[#0f2942]">Stock Summary</div>
                      <div className="text-[10px] text-slate-500">Units · Stock Groups · Multi-Godown · Batch Expiry</div>
                    </div>
                    <div className="px-3 py-1.5 rounded-lg bg-[#0f2942] text-amber-300 text-[10px] font-bold flex items-center gap-1">
                      <Plus size={12} /> Add Stock Item
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex-1">
                    <div className="grid grid-cols-12 bg-[#0f2942] text-amber-300 text-[9px] font-bold uppercase px-3 py-1.5">
                      <span className="col-span-4">Item Name</span>
                      <span className="col-span-3">Batch / Expiry</span>
                      <span className="col-span-2">Godown</span>
                      <span className="col-span-3 text-right">Closing Qty</span>
                    </div>
                    {saved && (
                      <div className="grid grid-cols-12 px-3 py-2 text-[10px] bg-emerald-50 border-b border-emerald-200 items-center font-mono">
                        <div className="col-span-4 font-sans font-extrabold text-[#0f2942]">Crocin Advance</div>
                        <div className="col-span-3 text-rose-700 font-bold">CR-101 · 04/28</div>
                        <div className="col-span-2 font-sans text-slate-600">Main</div>
                        <div className="col-span-3 text-right font-extrabold text-emerald-700">500 Strip</div>
                      </div>
                    )}
                    <div className="grid grid-cols-12 px-3 py-2 text-[10px] border-b border-slate-100 items-center font-mono">
                      <div className="col-span-4 font-sans font-bold text-[#0f2942]">Brufen 400mg</div>
                      <div className="col-span-3 text-slate-600">BR-204 · 06/27</div>
                      <div className="col-span-2 font-sans text-slate-600">Main</div>
                      <div className="col-span-3 text-right font-bold text-slate-800">600 Strip</div>
                    </div>
                  </div>
                  {saved && (
                    <div className="self-center px-3 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1.5">
                      <CheckCircle2 size={12} /> Stock Item saved with Batch &amp; Expiry!
                    </div>
                  )}
                </div>
              ) : (
                <div className="h-full bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2 bg-[#0f2942] text-amber-300 text-[11px] font-extrabold uppercase">Add Stock Item</div>
                  <div className="p-3.5 grid grid-cols-2 gap-2.5 text-[10px] flex-1">
                    <div>
                      <label className="text-[9px] font-bold text-slate-600 uppercase">Item Name *</label>
                      <div className={`mt-0.5 px-2 py-1.5 rounded border font-bold ${p >= 0.24 && p < 0.45 ? 'border-[#0f2942] ring-2 ring-blue-100' : 'border-slate-300 bg-slate-50'}`}>
                        {itemName || <span className="text-slate-400">e.g. Crocin Advance</span>}
                      </div>
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-600 uppercase">Unit, HSN &amp; GST</label>
                      <div className="mt-0.5 px-2 py-1.5 rounded border border-slate-300 bg-slate-50 font-semibold">Strip · 3004 · GST 12%</div>
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-600 uppercase">Batch No.</label>
                      <div className={`mt-0.5 px-2 py-1.5 rounded border font-mono font-bold ${p >= 0.5 && p < 0.64 ? 'border-[#0f2942] ring-2 ring-blue-100' : 'border-slate-300 bg-slate-50'}`}>
                        {batchVal || 'CR-101'}
                      </div>
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-600 uppercase">Opening Qty &amp; Godown</label>
                      <div className={`mt-0.5 px-2 py-1.5 rounded border font-mono font-bold ${p >= 0.64 && p < 0.74 ? 'border-[#0f2942] ring-2 ring-blue-100' : 'border-slate-300 bg-slate-50'}`}>
                        {qtyVal ? `${qtyVal} Strip · Main` : '0'}
                      </div>
                    </div>
                    <div className="col-span-2 grid grid-cols-2 gap-2.5">
                      <div className="px-2.5 py-1.5 rounded bg-blue-50 border border-blue-200 text-[9px] font-mono"><strong>Mfg Date:</strong> 2026-04-01</div>
                      <div className="px-2.5 py-1.5 rounded bg-rose-50 border border-rose-200 text-[9px] font-mono text-rose-700"><strong>Expiry Date:</strong> 2028-04-01</div>
                    </div>
                  </div>
                  <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex justify-end">
                    <div className="px-3.5 py-1.5 rounded-lg bg-[#0f2942] text-amber-300 text-[10px] font-extrabold flex items-center gap-1.5">
                      <Check size={12} /> Save Item
                    </div>
                  </div>
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'voucher-entry': {
        const salesActive = p >= 0.16;
        const partyPicked = p >= 0.34;
        const qtyVal = typeSlice('50', p, 0.54, 0.61);
        const rateVal = typeSlice('120', p, 0.62, 0.69);
        const calcReady = p >= 0.66;
        const saved = p >= 0.82;
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 42, y: 20 },
          { at: 0.15, x: 14, y: 14, click: true },
          { at: 0.33, x: 30, y: 34, click: true },
          { at: 0.52, x: 52, y: 54, click: true },
          { at: 0.77, x: 80, y: 86, click: true },
          { at: 0.94, x: 50, y: 50 }
        ];
        return (
          <ScreenShell title="Accounting Vouchers & GST Billing" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full flex flex-col gap-2">
              <div className="flex items-center gap-1 bg-[#0f2942] p-1.5 rounded-lg text-[9px] font-bold">
                {['F8 Sales', 'F9 Purchase', 'F6 Receipt', 'F5 Payment', 'F4 Contra', 'F7 Journal'].map((vt, i) => (
                  <span key={vt} className={`px-2 py-1 rounded ${i === 0 && salesActive ? 'bg-amber-400 text-slate-950 font-extrabold' : 'text-sky-100'}`}>
                    {vt}
                  </span>
                ))}
                <span className="ml-auto text-sky-200 font-mono">S-001</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[10px] bg-white p-2 rounded-lg border border-slate-200">
                <div className="col-span-2">
                  <div className="text-[9px] font-bold text-slate-500 uppercase">Party A/c Name</div>
                  <div className={`mt-0.5 px-2 py-1 rounded border font-bold ${partyPicked ? 'border-blue-300 bg-blue-50/50 text-[#0f2942]' : 'border-slate-300 bg-slate-50 text-slate-400'}`}>
                    {partyPicked ? 'Ramesh Traders (Sundry Debtors)' : '-- Select Party --'}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase">Date</div>
                  <div className="mt-0.5 px-2 py-1 rounded border border-slate-300 bg-slate-50 font-mono font-bold">01-04-2026</div>
                </div>
              </div>
              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden flex-1 flex flex-col">
                <div className="grid grid-cols-12 bg-slate-100 px-2.5 py-1.5 text-[9px] font-bold uppercase text-slate-600 border-b border-slate-200">
                  <span className="col-span-4">Stock Item / Batch</span>
                  <span className="col-span-2 text-right">Qty</span>
                  <span className="col-span-2 text-right">Rate</span>
                  <span className="col-span-2 text-right">GST</span>
                  <span className="col-span-2 text-right">Amount</span>
                </div>
                <div className="grid grid-cols-12 px-2.5 py-2 text-[10px] font-mono items-center">
                  <div className="col-span-4 font-sans">
                    <div className="font-bold text-[#0f2942]">Crocin Advance</div>
                    <div className="text-[9px] text-slate-500">Batch CR-101 · Exp 04/28</div>
                  </div>
                  <div className="col-span-2 text-right font-bold">{qtyVal || '0'}</div>
                  <div className="col-span-2 text-right font-bold">{rateVal ? `₹${rateVal}` : '₹0'}</div>
                  <div className="col-span-2 text-right text-slate-600">18%</div>
                  <div className="col-span-2 text-right font-extrabold text-[#0f2942]">{calcReady ? '₹6,000' : '₹0'}</div>
                </div>
                <div className="mt-auto px-2.5 py-2 bg-slate-50 flex items-center justify-between text-[10px] font-mono">
                  <div className="text-slate-600">CGST (9%): <strong>{calcReady ? '₹540' : '₹0'}</strong> · SGST (9%): <strong>{calcReady ? '₹540' : '₹0'}</strong></div>
                  <div className="text-xs font-extrabold text-[#0f2942]">Total: {calcReady ? '₹7,080' : '₹0'}</div>
                </div>
              </div>
              <div className="flex items-center justify-between">
                {saved ? (
                  <div className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1.5">
                    <CheckCircle2 size={12} /> Voucher S-001 Saved! Print / PDF Ready
                  </div>
                ) : (
                  <span className="text-[9px] text-slate-500 font-mono">Press Ctrl+A to save · Multi-GST &amp; Discount supported</span>
                )}
                <div className={`px-3.5 py-1.5 rounded-lg bg-[#0f2942] text-amber-300 text-[10px] font-extrabold flex items-center gap-1.5 ${p >= 0.75 && p < 0.85 ? 'ring-2 ring-amber-400' : ''}`}>
                  <Check size={12} /> Save Voucher (Ctrl+A)
                </div>
              </div>
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'order-processing': {
        const activeIdx = Math.min(3, Math.floor(p * 4.4));
        const stages = [
          { code: 'PO-1', label: 'Purchase Order', detail: '120 Pair · Pending', amt: '₹24,000', hit: 'No stock hit' },
          { code: 'RN-1', label: 'Receipt Note', detail: '80 Pair · Linked PO-1', amt: '₹16,000', hit: 'Stock +80' },
          { code: 'PUR-1', label: 'Purchase Bill', detail: 'Linked RN-1 · GST', amt: '₹16,000', hit: 'P&L + GST' },
          { code: 'PAY-1', label: 'Payment', detail: 'Bank / Cash Paid', amt: '₹8,000', hit: 'Bal ₹8,000' }
        ];
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 16, y: 45, click: true },
          { at: 0.28, x: 39, y: 45, click: true },
          { at: 0.56, x: 62, y: 45, click: true },
          { at: 0.82, x: 85, y: 45, click: true }
        ];
        return (
          <ScreenShell title="Purchase & Sales Order Processing" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3.5 h-full flex flex-col justify-between gap-2.5">
              <div className="grid grid-cols-4 gap-2 flex-1 items-center">
                {stages.map((st, idx) => {
                  const done = idx <= activeIdx;
                  const current = idx === activeIdx;
                  return (
                    <div
                      key={st.code}
                      className={`rounded-xl border p-2.5 transition-all h-36 flex flex-col justify-between ${
                        current ? 'bg-amber-50 border-amber-400 shadow-md scale-[1.03]' : done ? 'bg-emerald-50 border-emerald-300' : 'bg-white border-slate-200 opacity-50'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono font-bold text-slate-500">
                        <span>{st.code}</span>
                        {done && <CheckCircle2 size={12} className="text-emerald-600" />}
                      </div>
                      <div>
                        <div className="text-[11px] font-extrabold text-[#0f2942]">{st.label}</div>
                        <div className="text-[9px] text-slate-600 mt-0.5">{st.detail}</div>
                      </div>
                      <div>
                        <div className="text-xs font-mono font-extrabold text-slate-900">{st.amt}</div>
                        <div className="text-[9px] font-bold text-emerald-700 mt-0.5">{st.hit}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 flex items-center justify-between text-[10px]">
                <span className="font-bold text-[#0f2942]">Same flow works for Sales: SO → Delivery Note → Sales Bill → Receipt</span>
                <span className="font-mono font-bold text-emerald-700">No Double Counting</span>
              </div>
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'budgets-scenarios': {
        const showScenario = p >= 0.68;
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 40, y: 30 },
          { at: 0.35, x: 50, y: 50 },
          { at: 0.66, x: 32, y: 15, click: true },
          { at: 0.9, x: 70, y: 56 }
        ];
        return (
          <ScreenShell title="Budgets & Scenario Projections" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <div className="flex gap-1 bg-[#0f2942] p-1 rounded-lg text-[9px] font-bold">
                  <span className={`px-2.5 py-1 rounded ${!showScenario ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}>Budgets</span>
                  <span className={`px-2.5 py-1 rounded ${showScenario ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}>Scenarios</span>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-[#0f2942] text-amber-300 text-[9px] font-bold">+ Create</span>
              </div>
              {!showScenario ? (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 space-y-3 text-[10px]">
                  {[
                    { name: 'Indirect Expenses (FY)', budget: '₹2,00,000', pct: 74, over: false },
                    { name: 'Salary Ledger', budget: '₹1,00,000', pct: 92, over: false },
                    { name: 'Marketing Dept (Cost Centre)', budget: '₹50,000', pct: 108, over: true }
                  ].map((r) => (
                    <div key={r.name} className="space-y-1">
                      <div className="flex justify-between font-bold">
                        <span className="text-[#0f2942]">{r.name}</span>
                        <span className={`font-mono ${r.over ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {r.budget} · {r.pct}% {r.over ? 'OVER' : 'OK'}
                        </span>
                      </div>
                      <div className="h-2.5 bg-slate-200 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full ${r.over ? 'bg-rose-500' : r.pct > 85 ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, Math.round(r.pct * Math.min(1, p * 2.1)))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 flex flex-col justify-between">
                  <div className="text-xs font-extrabold text-[#0f2942]">Q1 Expansion Projection (What-If Scenario)</div>
                  <div className="flex flex-wrap gap-2 text-[9px] font-bold">
                    <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-700">✓ Include Actuals</span>
                    <span className="px-2 py-1 rounded bg-blue-50 border border-blue-200 text-blue-700">✓ Pending Sales Orders</span>
                    <span className="px-2 py-1 rounded bg-amber-50 border border-amber-200 text-amber-800">✓ Optional Vouchers</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 font-mono">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-[9px] font-sans text-slate-500 font-semibold">Actual Net Profit</div>
                      <div className="text-sm font-extrabold text-[#0f2942]">₹1,24,500</div>
                    </div>
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300">
                      <div className="text-[9px] font-sans text-emerald-700 font-semibold">Projected Profit</div>
                      <div className="text-sm font-extrabold text-emerald-800">₹2,18,000</div>
                    </div>
                  </div>
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'reports': {
        const activeTab: 'DAYBOOK' | 'PL' | 'BS' | 'GST' = p < 0.28 ? 'DAYBOOK' : p < 0.56 ? 'PL' : p < 0.72 ? 'BS' : 'GST';
        const exported = p >= 0.84;
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 14, y: 14 },
          { at: 0.26, x: 31, y: 14, click: true },
          { at: 0.54, x: 49, y: 14, click: true },
          { at: 0.7, x: 64, y: 14, click: true },
          { at: 0.82, x: 78, y: 28, click: true },
          { at: 0.96, x: 68, y: 50 }
        ];
        return (
          <ScreenShell title="All Reports & Financial Statements" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1 bg-[#0f2942] p-1.5 rounded-lg text-[9px] font-bold">
                {[
                  { id: 'DAYBOOK', label: 'Day Book' },
                  { id: 'PL', label: 'Profit & Loss' },
                  { id: 'BS', label: 'Balance Sheet' },
                  { id: 'GST', label: 'GST' }
                ].map((tb) => (
                  <span key={tb.id} className={`px-2 py-1 rounded ${activeTab === tb.id ? 'bg-amber-400 text-slate-950 font-extrabold' : 'text-sky-100'}`}>
                    {tb.label}
                  </span>
                ))}
                <span className="ml-auto text-[8px] text-sky-200 font-normal">+ Trial Bal · Ledger · Cash Flow · Ratios</span>
              </div>
              <div className="flex items-center justify-between px-1">
                <div className="text-xs font-extrabold text-[#0f2942]">
                  {activeTab === 'DAYBOOK' && 'Day Book Register'}
                  {activeTab === 'PL' && 'Profit & Loss Account'}
                  {activeTab === 'BS' && 'Balance Sheet (FY 2026-27)'}
                  {activeTab === 'GST' && 'GST Payable Summary'}
                </div>
                <div className="flex items-center gap-1.5 text-[9px] font-bold">
                  <span className={`px-2 py-1 rounded border flex items-center gap-1 ${exported ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-white border-slate-300 text-slate-700'}`}>
                    <Download size={10} /> Export Excel
                  </span>
                  <span className="px-2 py-1 rounded bg-white border border-slate-300 text-slate-700 flex items-center gap-1">
                    <Printer size={10} /> Print PDF
                  </span>
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3 flex-1 font-mono text-[10px] space-y-2">
                {activeTab === 'DAYBOOK' && (
                  <>
                    <div className="flex justify-between font-bold text-[#0f2942] border-b border-slate-200 pb-1"><span>01-04 · Sales S-001 · Ramesh Traders</span><span className="text-emerald-700">₹7,080 Dr</span></div>
                    <div className="flex justify-between border-b border-slate-100 pb-1"><span>01-04 · Purchase P-001 · Apex Pharma</span><span className="text-rose-700">₹28,500 Cr</span></div>
                    <div className="flex justify-between"><span>01-04 · Receipt R-001 · HDFC Bank</span><span className="text-emerald-700">₹25,000 Dr</span></div>
                  </>
                )}
                {activeTab === 'PL' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5 border-r border-slate-200 pr-3">
                      <div className="font-bold text-rose-700 uppercase text-[9px]">Expenses</div>
                      <div className="flex justify-between"><span>Purchases</span><span>₹2,10,000</span></div>
                      <div className="flex justify-between"><span>Indirect Exp.</span><span>₹42,000</span></div>
                      <div className="flex justify-between font-extrabold text-emerald-700 border-t pt-1"><span>Net Profit</span><span>₹1,24,500</span></div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-bold text-emerald-700 uppercase text-[9px]">Income</div>
                      <div className="flex justify-between"><span>Sales Accounts</span><span>₹3,26,500</span></div>
                      <div className="flex justify-between"><span>Closing Stock</span><span>₹50,000</span></div>
                      <div className="flex justify-between font-extrabold text-[#0f2942] border-t pt-1"><span>Total</span><span>₹3,76,500</span></div>
                    </div>
                  </div>
                )}
                {activeTab === 'BS' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5 border-r border-slate-200 pr-3">
                      <div className="font-bold text-[#0f2942] uppercase text-[9px]">Liabilities</div>
                      <div className="flex justify-between"><span>Capital A/c</span><span>₹5,00,000</span></div>
                      <div className="flex justify-between"><span>Net Profit</span><span>₹1,24,500</span></div>
                      <div className="flex justify-between"><span>Creditors</span><span>₹45,000</span></div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-bold text-[#0f2942] uppercase text-[9px]">Assets</div>
                      <div className="flex justify-between"><span>Bank &amp; Cash</span><span>₹1,82,400</span></div>
                      <div className="flex justify-between"><span>Closing Stock</span><span>₹3,10,000</span></div>
                      <div className="flex justify-between"><span>Debtors</span><span>₹1,77,100</span></div>
                    </div>
                  </div>
                )}
                {activeTab === 'GST' && (
                  <div className="space-y-2">
                    <div className="flex justify-between"><span>Output GST (Sales)</span><span className="font-bold">₹45,000</span></div>
                    <div className="flex justify-between"><span>Input Tax Credit (Purchase)</span><span className="font-bold">− ₹28,500</span></div>
                    <div className="flex justify-between text-xs font-extrabold text-[#0f2942] border-t pt-2"><span>Net GST Payable</span><span>₹16,500</span></div>
                  </div>
                )}
              </div>
              {exported && (
                <div className="self-center px-3 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1.5">
                  <CheckCircle2 size={12} /> Report exported to Excel!
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'brs': {
        const bankSelected = p >= 0.16;
        const row1Cleared = p >= 0.56;
        const row2Cleared = p >= 0.76;
        const unclearedDep = row1Cleared ? 0 : 25000;
        const unclearedWith = row2Cleared ? 0 : 10000;
        const bookBal = 145000;
        const bankBal = bookBal - unclearedDep + unclearedWith;
        const reconciled = row1Cleared && row2Cleared;
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 40, y: 20 },
          { at: 0.15, x: 38, y: 14, click: true },
          { at: 0.34, x: 42, y: 34 },
          { at: 0.54, x: 88, y: 62, click: true },
          { at: 0.74, x: 88, y: 74, click: true },
          { at: 0.92, x: 84, y: 34 }
        ];
        return (
          <ScreenShell title="Bank Reconciliation Statement (BRS)" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full flex flex-col gap-2">
              <div className="flex items-center justify-between bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 text-[10px]">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#0f2942] uppercase text-[9px]">Bank Ledger:</span>
                  <span className={`px-2 py-0.5 rounded border font-bold ${bankSelected ? 'border-blue-400 bg-blue-50 text-[#0f2942]' : 'border-slate-300 bg-slate-50 text-slate-400'}`}>
                    {bankSelected ? 'HDFC Bank A/c' : '-- Choose Bank --'}
                  </span>
                </div>
                <span className="px-2 py-1 rounded bg-[#0f2942] text-amber-300 font-bold flex items-center gap-1 text-[9px]">
                  <Upload size={10} /> Scan / Import Statement
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-[9px] font-mono">
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <div className="text-slate-500 font-sans font-semibold">Balance as per Books</div>
                  <div className="text-xs font-extrabold text-[#0f2942] mt-0.5">₹{bookBal.toLocaleString('en-IN')}</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-rose-200">
                  <div className="text-rose-600 font-sans font-semibold">(-) Uncleared Deposits</div>
                  <div className="text-xs font-extrabold text-rose-700 mt-0.5">₹{unclearedDep.toLocaleString('en-IN')}</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-emerald-200">
                  <div className="text-emerald-700 font-sans font-semibold">(+) Uncleared Withdrawals</div>
                  <div className="text-xs font-extrabold text-emerald-700 mt-0.5">₹{unclearedWith.toLocaleString('en-IN')}</div>
                </div>
                <div className={`p-2 rounded-lg border ${reconciled ? 'bg-emerald-50 border-emerald-400' : 'bg-indigo-50 border-indigo-200'}`}>
                  <div className="text-indigo-700 font-sans font-semibold">Balance as per Bank</div>
                  <div className="text-xs font-extrabold text-indigo-950 mt-0.5">₹{bankBal.toLocaleString('en-IN')}</div>
                </div>
              </div>
              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden flex-1">
                <div className="grid grid-cols-12 bg-[#0f2942] text-amber-300 text-[9px] font-bold uppercase px-2.5 py-1.5">
                  <span className="col-span-2">Date</span>
                  <span className="col-span-3">Particulars</span>
                  <span className="col-span-2 text-right">Amount</span>
                  <span className="col-span-3 text-center">Bank Clearing Date</span>
                  <span className="col-span-2 text-right">Action</span>
                </div>
                <div className={`grid grid-cols-12 px-2.5 py-2 text-[10px] font-mono items-center border-b border-slate-100 ${row1Cleared ? 'bg-emerald-50/50' : ''}`}>
                  <span className="col-span-2 font-bold">01-04</span>
                  <span className="col-span-3 font-sans font-bold text-[#0f2942] truncate">Ramesh Traders</span>
                  <span className="col-span-2 text-right font-bold text-emerald-700">+₹25,000</span>
                  <span className="col-span-3 text-center"><span className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[9px]">{row1Cleared ? '2026-04-01' : 'dd-mm-yyyy'}</span></span>
                  <span className="col-span-2 text-right"><span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${row1Cleared ? 'text-emerald-700' : 'bg-blue-50 border border-blue-200 text-[#0f2942]'}`}>{row1Cleared ? 'Cleared ✓' : 'Clear Today'}</span></span>
                </div>
                <div className={`grid grid-cols-12 px-2.5 py-2 text-[10px] font-mono items-center ${row2Cleared ? 'bg-emerald-50/50' : ''}`}>
                  <span className="col-span-2 font-bold">02-04</span>
                  <span className="col-span-3 font-sans font-bold text-[#0f2942] truncate">Apex Pharma</span>
                  <span className="col-span-2 text-right font-bold text-rose-700">−₹10,000</span>
                  <span className="col-span-3 text-center"><span className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[9px]">{row2Cleared ? '2026-04-02' : 'dd-mm-yyyy'}</span></span>
                  <span className="col-span-2 text-right"><span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${row2Cleared ? 'text-emerald-700' : 'bg-blue-50 border border-blue-200 text-[#0f2942]'}`}>{row2Cleared ? 'Cleared ✓' : 'Clear Today'}</span></span>
                </div>
              </div>
              {reconciled && (
                <div className="self-center px-3 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1.5">
                  <CheckCircle2 size={12} /> Reconciled! Bank Balance = Books Balance (₹1,45,000)
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }

      case 'payroll-settings-ai': {
        const sub: 'PAYROLL' | 'SETTINGS' | 'AI' = p < 0.34 ? 'PAYROLL' : p < 0.66 ? 'SETTINGS' : 'AI';
        const cursorKeyframes: CursorKeyframe[] = [
          { at: 0, x: 18, y: 15, click: true },
          { at: 0.34, x: 46, y: 15, click: true },
          { at: 0.66, x: 78, y: 15, click: true },
          { at: 0.9, x: 60, y: 60 }
        ];
        return (
          <ScreenShell title="Payroll, Settings & Smart AI Assistant" stepBadge={activeStepCopy.stepBadge}>
            <div className="p-3 h-full flex flex-col gap-2.5">
              <div className="flex gap-1 bg-[#0f2942] p-1 rounded-lg text-[9px] font-bold">
                <span className={`px-2.5 py-1 rounded flex items-center gap-1 ${sub === 'PAYROLL' ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}><Users size={10} /> Payroll</span>
                <span className={`px-2.5 py-1 rounded flex items-center gap-1 ${sub === 'SETTINGS' ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}><SlidersHorizontal size={10} /> Settings</span>
                <span className={`px-2.5 py-1 rounded flex items-center gap-1 ${sub === 'AI' ? 'bg-amber-400 text-slate-950' : 'text-sky-100'}`}><Bot size={10} /> AI Assistant (Alt+A)</span>
              </div>

              {sub === 'PAYROLL' && (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 space-y-2 text-[10px]">
                  <div className="font-extrabold text-[#0f2942] text-xs">Employees &amp; Monthly Salary Vouchers</div>
                  {[
                    ['Arjun Patel', 'Accountant · Present 26/26', '₹28,000'],
                    ['Meera Shah', 'Sales Exec · Present 25/26', '₹22,000']
                  ].map(([n, role, sal]) => (
                    <div key={n} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                      <div><div className="font-bold text-[#0f2942]">{n}</div><div className="text-[9px] text-slate-500">{role}</div></div>
                      <span className="font-mono font-extrabold text-emerald-700">{sal}</span>
                    </div>
                  ))}
                </div>
              )}

              {sub === 'SETTINGS' && (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-2 gap-2 text-[10px]">
                  {['GST & Multi-Tax', 'Batch-wise + Expiry', 'Multi-Godown Tracking', 'Budgets & Scenarios', 'Payroll Module', 'Dark Mode · EN/हिंदी/ગુજ'].map((item) => (
                    <div key={item} className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between font-bold text-[#0f2942]">
                      <span>{item}</span>
                      <span className="w-6 h-3.5 rounded-full bg-emerald-500 flex items-center justify-end p-0.5"><span className="w-2.5 h-2.5 rounded-full bg-white" /></span>
                    </div>
                  ))}
                </div>
              )}

              {sub === 'AI' && (
                <div className="flex-1 bg-white rounded-xl border border-slate-200 p-3 flex flex-col justify-between text-[10px]">
                  <div className="flex justify-end">
                    <div className="bg-[#0f2942] text-white rounded-xl px-3 py-1.5 max-w-[85%]">
                      <div className="text-amber-300 text-[9px] flex items-center gap-1 font-bold"><Paperclip size={10} /> Bill_Sheet.png</div>
                      Company, Budget, Scenario aur puri entry bana do!
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1">
                    {['New Company & Ledgers created', 'Stock Items, Batches & Vouchers saved', 'Budget & Scenario Projection ready'].map((msg) => (
                      <div key={msg} className="flex items-center gap-1.5 text-emerald-800 font-semibold">
                        <CheckCircle2 size={12} className="text-emerald-600" /> {msg}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <AnimatedCursor progress={p} keyframes={cursorKeyframes} />
            </div>
          </ScreenShell>
        );
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-[#071321]/85 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-5 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Full App Practical Demo Video"
      data-global-modal="true"
    >
      <div className="w-full max-w-5xl bg-[#0c1d31] text-white rounded-2xl shadow-2xl border border-white/15 overflow-hidden flex flex-col max-h-[94vh]">
        {/* Top Theater Bar */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#081523] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
              <Play size={14} className="fill-slate-950 ml-0.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">Smart Accounting — Complete App Demo (All Features)</h2>
              <div className="text-[11px] text-sky-200/80 flex items-center gap-1.5">
                <span>{formatTime(TOTAL_DURATION)} Full Tutorial</span>
                <span aria-hidden="true">·</span>
                <span>Chapter {sceneMeta.index + 1} of {DEMO_SCENES.length}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-white/10 rounded-lg p-0.5 text-[11px] font-bold">
              {([
                { code: 'en', label: 'EN' },
                { code: 'hi', label: 'हिंदी' },
                { code: 'gu', label: 'ગુજ' }
              ] as { code: LangCode; label: string }[]).map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => {
                    lastSpokenSceneRef.current = null;
                    setLang(opt.code);
                  }}
                  className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${lang === opt.code ? 'bg-amber-400 text-slate-950' : 'text-sky-100 hover:text-white'}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white cursor-pointer"
              aria-label="Close demo video"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Main Video Area + Playlist */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <div className="flex-1 min-w-0 flex flex-col bg-gradient-to-br from-[#071423] via-[#0d243c] to-[#113152] relative">
            <div
              className="flex-1 min-h-[290px] sm:min-h-[370px] flex flex-col items-center justify-center p-3 sm:p-5 relative cursor-pointer overflow-hidden"
              onClick={togglePlay}
            >
              <div className="mb-2 text-center">
                <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300">{sceneMeta.scene.title[lang]}</div>
                <div className="text-[11px] text-sky-200/85">{sceneMeta.scene.subtitle[lang]}</div>
              </div>
              <div className="w-full flex items-center justify-center">{renderPracticalScreen()}</div>

              {(!isPlaying || isEnded) && (
                <div
                  className="absolute inset-0 bg-[#050d17]/55 backdrop-blur-[1px] flex flex-col items-center justify-center gap-3 p-4 z-40"
                  onClick={(e) => e.stopPropagation()}
                >
                  {isEnded ? (
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => jumpToScene(0)}
                        className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs flex items-center gap-2 shadow-lg cursor-pointer"
                      >
                        <RotateCcw size={15} />
                        <span>Replay Demo</span>
                      </button>
                      {onStartQuickTour && (
                        <button
                          type="button"
                          onClick={() => {
                            handleClose();
                            onStartQuickTour();
                          }}
                          className="px-5 py-2.5 rounded-xl bg-[#0f2942] hover:bg-[#163d66] text-amber-200 border border-amber-300/40 font-bold text-xs flex items-center gap-2 shadow-lg cursor-pointer"
                        >
                          <Compass size={15} />
                          <span>Start Quick Tour</span>
                          <ArrowRight size={13} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="w-16 h-16 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 flex items-center justify-center shadow-2xl transition-transform hover:scale-105 cursor-pointer"
                      aria-label="Play demo video"
                    >
                      <Play size={28} className="fill-slate-950 ml-1" />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="px-4 sm:px-6 py-2.5 bg-black/60 border-t border-white/10 text-center min-h-[48px] flex items-center justify-center">
              <p className="text-xs sm:text-[13px] text-white/95 leading-snug max-w-3xl mx-auto">
                <span className="text-amber-300 font-bold mr-2">{activeStepCopy.stepBadge} —</span>
                {activeStepCopy.caption}
              </p>
            </div>

            <div className="px-4 py-3 bg-[#081523] border-t border-white/10 space-y-2 shrink-0">
              <input
                type="range"
                min={0}
                max={TOTAL_DURATION}
                step={0.1}
                value={elapsed}
                onChange={(e) => {
                  lastSpokenSceneRef.current = null;
                  setElapsed(Number(e.target.value));
                }}
                aria-label="Demo video timeline"
                className="w-full h-1.5 accent-amber-400 bg-white/20 rounded-full cursor-pointer"
              />
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button type="button" onClick={() => jumpToScene(sceneMeta.index - 1)} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer" title="Previous chapter">
                    <SkipBack size={14} />
                  </button>
                  <button type="button" onClick={togglePlay} className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer">
                    {isPlaying && !isEnded ? <Pause size={14} /> : <Play size={14} className="fill-slate-950" />}
                    <span>{isEnded ? 'Replay' : isPlaying ? 'Pause' : 'Play'}</span>
                  </button>
                  <button type="button" onClick={() => jumpToScene(sceneMeta.index + 1)} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer" title="Next chapter">
                    <SkipForward size={14} />
                  </button>
                  <span className="font-mono text-[11px] text-sky-200 ml-1 tabular-nums">{formatTime(elapsed)} / {formatTime(TOTAL_DURATION)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      lastSpokenSceneRef.current = null;
                      setVoiceEnabled((v) => !v);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                      voiceEnabled ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40' : 'bg-white/10 hover:bg-white/20 text-sky-100 border border-transparent'
                    }`}
                    title="Toggle voiceover narration"
                  >
                    {voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    <span className="hidden sm:inline">{voiceEnabled ? 'Voice On' : 'Voice Off'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpeed((s) => (s === 1 ? 1.25 : s === 1.25 ? 1.5 : s === 1.5 ? 2 : 1))}
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 font-mono font-bold text-[11px] cursor-pointer"
                    title="Playback speed"
                  >
                    {speed}x
                  </button>
                </div>
              </div>
            </div>
          </div>

          <aside className="lg:w-64 bg-[#091829] border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col shrink-0 max-h-44 lg:max-h-none">
            <div className="px-3.5 py-2.5 border-b border-white/10 text-[11px] font-bold uppercase tracking-wider text-amber-300 shrink-0">
              All Features ({DEMO_SCENES.length})
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {DEMO_SCENES.map((sc, idx) => {
                const ScIcon = sc.icon;
                const active = idx === sceneMeta.index;
                const passed = idx < sceneMeta.index;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => jumpToScene(idx)}
                    className={`w-full flex items-start gap-2.5 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                      active ? 'bg-amber-400/20 border border-amber-300/40 text-white' : 'hover:bg-white/10 border border-transparent text-sky-100/85'
                    }`}
                  >
                    <span className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${active ? 'bg-amber-400 text-slate-950' : passed ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/10 text-sky-200'}`}>
                      {passed ? <Check size={11} /> : <ScIcon size={11} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold truncate">{sc.title[lang]}</div>
                      <div className="text-[9px] text-sky-200/70 font-mono">{sc.durationSec}s</div>
                    </div>
                  </button>
                );
              })}
            </div>
            {onStartQuickTour && (
              <div className="p-2.5 border-t border-white/10 shrink-0 hidden lg:block">
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onStartQuickTour();
                  }}
                  className="w-full py-2 rounded-lg bg-[#163d66] hover:bg-[#1e4f82] text-amber-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Compass size={13} />
                  <span>Open Quick Tour</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
