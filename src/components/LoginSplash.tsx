import React, { useEffect, useRef, useState } from 'react';
import SmartAccountingLogo from './SmartAccountingLogo';

interface LoginSplashProps {
  userName?: string;
  onComplete: () => void;
}

export default function LoginSplash({ userName, onComplete }: LoginSplashProps) {
  const [exiting, setExiting] = useState(false);
  const completedRef = useRef(false);

  const finish = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    setExiting(true);
    window.setTimeout(() => {
      onComplete();
    }, 320);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      finish();
    }, 2800);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        finish();
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  return (
    <div
      onClick={finish}
      role="status"
      aria-live="polite"
      className={`fixed inset-0 z-[100] h-screen w-screen flex flex-col items-center justify-center bg-gradient-to-br from-[#071527] via-[#0c2038] to-[#0b3b49] text-white select-none overflow-hidden cursor-pointer transition-all duration-300 ${
        exiting ? 'opacity-0 scale-[1.015]' : 'opacity-100 scale-100'
      }`}
    >
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="w-80 h-80 sm:w-[420px] sm:h-[420px] rounded-full bg-teal-500/12 blur-3xl" />
      </div>

      <div className="relative z-10 flex flex-col items-center text-center px-6 animate-splash-pop">
        <div className="mb-6">
          <SmartAccountingLogo variant="dark" size="lg" showWordmark={false} />
        </div>

        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          SMART <span className="text-teal-300">ACCOUNTING</span>
        </h1>

        <p className="mt-2 text-xs sm:text-sm font-semibold tracking-widest uppercase text-slate-300/85">
          Cloud Accounting · AI Edition
        </p>

        <div className="mt-7 w-56 sm:w-64 h-1.5 rounded-full bg-white/15 overflow-hidden">
          <div className="h-full rounded-full bg-gradient-to-r from-teal-300 via-teal-400 to-sky-300 animate-splash-progress" />
        </div>

        <p className="mt-3 text-xs text-slate-300 font-medium">
          {userName ? `Welcome back, ${userName}` : 'Opening workspace…'}
        </p>
      </div>
    </div>
  );
}
