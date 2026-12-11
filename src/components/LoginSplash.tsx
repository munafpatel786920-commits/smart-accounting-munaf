import React, { useEffect, useRef, useState } from 'react';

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
    }, 3200);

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
      className={`fixed inset-0 z-[100] h-screen w-screen flex flex-col items-center justify-center bg-gradient-to-br from-[#071527] via-[#0f2942] to-[#0b3b49] text-white select-none overflow-hidden cursor-pointer transition-all duration-300 ${
        exiting ? 'opacity-0 scale-[1.015]' : 'opacity-100 scale-100'
      }`}
    >
      {/* Subtle Ambient Accent Glow */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="w-72 h-72 sm:w-96 sm:h-96 rounded-full bg-amber-400/12 blur-3xl" />
      </div>

      <div className="relative z-10 flex flex-col items-center text-center px-6 animate-splash-pop">
        {/* Square Logo Badge */}
        <div
          data-keep-light="true"
          className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl bg-white p-2.5 shadow-2xl border-2 border-amber-300/75 flex items-center justify-center mb-6"
        >
          <img
            src="/assets/aistudio/global_software_square.png"
            alt="Global Software Logo"
            data-keep-light="true"
            className="w-full h-full object-contain"
          />
        </div>

        {/* Brand Title */}
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          Smart <span className="text-amber-300">Accounting</span>
        </h1>

        <p className="mt-2 text-xs sm:text-sm font-semibold tracking-widest uppercase text-sky-200/85">
          Global Software · Empowering Your Digital World
        </p>

        {/* Smooth Progress Indicator */}
        <div className="mt-7 w-56 sm:w-64 h-1.5 rounded-full bg-white/15 overflow-hidden">
          <div className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-sky-300 animate-splash-progress" />
        </div>

        <p className="mt-3 text-xs text-sky-100/80 font-medium">
          {userName ? `Welcome, ${userName}` : 'Opening workspace...'}
        </p>
      </div>
    </div>
  );
}
