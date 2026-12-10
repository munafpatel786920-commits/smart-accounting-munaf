import React, { useState, useEffect, useCallback } from 'react';
import { X, Delete, RotateCcw, Calculator as CalcIcon } from 'lucide-react';

interface CalculatorProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function Calculator({ isOpen, onClose }: CalculatorProps) {
  const [display, setDisplay] = useState('0');
  const [equation, setEquation] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [shouldReset, setShouldReset] = useState(false);

  const calculate = useCallback(() => {
    try {
      // Using Function constructor as a safer alternative to eval for simple math
      // In a real production app, use a math library like mathjs
      const result = new Function(`return ${equation.replace(/x/g, '*').replace(/÷/g, '/')}`)();
      const formattedResult = Number.isInteger(result) ? result.toString() : result.toFixed(2).replace(/\.?0+$/, '');
      
      setHistory(prev => [equation + ' = ' + formattedResult, ...prev].slice(0, 5));
      setDisplay(formattedResult);
      setEquation(formattedResult);
      setShouldReset(true);
    } catch (error) {
      setDisplay('Error');
      setShouldReset(true);
    }
  }, [equation]);

  const handleNumber = (num: string) => {
    if (shouldReset) {
      setDisplay(num);
      setEquation(num);
      setShouldReset(false);
    } else {
      setDisplay(prev => (prev === '0' ? num : prev + num));
      setEquation(prev => prev + num);
    }
  };

  const handleOperator = (op: string) => {
    setShouldReset(false);
    setDisplay('0');
    setEquation(prev => {
      const lastChar = prev.slice(-1);
      if (['+', '-', 'x', '÷'].includes(lastChar)) {
        return prev.slice(0, -1) + op;
      }
      return prev + op;
    });
  };

  const clear = () => {
    setDisplay('0');
    setEquation('');
    setShouldReset(false);
  };

  const backspace = () => {
    if (display.length > 1) {
      setDisplay(prev => prev.slice(0, -1));
      setEquation(prev => prev.slice(0, -1));
    } else {
      setDisplay('0');
      setEquation(prev => prev.slice(0, -1));
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key >= '0' && e.key <= '9') handleNumber(e.key);
      if (e.key === '.') handleNumber('.');
      if (e.key === '+') handleOperator('+');
      if (e.key === '-') handleOperator('-');
      if (e.key === '*') handleOperator('x');
      if (e.key === '/') handleOperator('÷');
      if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        calculate();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
      if (e.key === 'Backspace') backspace();
      if (e.key === 'c' || e.key === 'C') clear();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, equation, calculate, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed bottom-11 right-4 w-72 bg-white rounded-xl shadow-2xl border border-slate-200 z-[100] overflow-hidden flex flex-col">
      {/* Header */}
      <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] px-3.5 py-2.5 flex items-center justify-between text-white">
        <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-amber-300">
          <CalcIcon size={15} />
          <span>Calculator</span>
        </div>
        <button
          onClick={onClose}
          className="text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white px-2 py-0.5 rounded border border-white/20 cursor-pointer flex items-center gap-1"
          title="Close (Esc)"
        >
          <X size={13} />
          <span>Esc</span>
        </button>
      </div>

      {/* Display */}
      <div className="bg-[#091b2e] p-4 text-right border-b border-slate-800">
        <div className="text-sky-300/70 text-xs font-mono h-4 mb-1 overflow-hidden whitespace-nowrap">
          {equation || ' '}
        </div>
        <div className="text-white text-3xl font-mono font-bold tabular-nums overflow-hidden whitespace-nowrap">
          {display}
        </div>
      </div>

      {/* History */}
      {history.length > 0 && (
        <div className="bg-slate-50 px-4 py-2 border-b border-slate-200 max-h-20 overflow-y-auto">
          {history.map((item, i) => (
            <div key={i} className="text-[10px] text-slate-500 font-mono text-right truncate tabular-nums">
              {item}
            </div>
          ))}
        </div>
      )}

      {/* Buttons */}
      <div className="p-3 grid grid-cols-4 gap-2 bg-[#e8eef5]">
        <button onClick={clear} className="p-2.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg font-bold hover:bg-rose-100 transition-colors cursor-pointer">C</button>
        <button onClick={backspace} className="p-2.5 bg-slate-200 text-slate-700 border border-slate-300 rounded-lg font-bold hover:bg-slate-300 transition-colors flex items-center justify-center cursor-pointer">
          <Delete size={17} />
        </button>
        <button onClick={() => handleOperator('÷')} className="p-2.5 bg-blue-50 text-[#0f2942] border border-blue-200 rounded-lg font-bold hover:bg-blue-100 transition-colors cursor-pointer">÷</button>
        <button onClick={() => handleOperator('x')} className="p-2.5 bg-blue-50 text-[#0f2942] border border-blue-200 rounded-lg font-bold hover:bg-blue-100 transition-colors cursor-pointer">×</button>

        <button onClick={() => handleNumber('7')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">7</button>
        <button onClick={() => handleNumber('8')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">8</button>
        <button onClick={() => handleNumber('9')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">9</button>
        <button onClick={() => handleOperator('-')} className="p-2.5 bg-blue-50 text-[#0f2942] border border-blue-200 rounded-lg font-bold hover:bg-blue-100 transition-colors cursor-pointer">−</button>

        <button onClick={() => handleNumber('4')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">4</button>
        <button onClick={() => handleNumber('5')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">5</button>
        <button onClick={() => handleNumber('6')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">6</button>
        <button onClick={() => handleOperator('+')} className="p-2.5 bg-blue-50 text-[#0f2942] border border-blue-200 rounded-lg font-bold hover:bg-blue-100 transition-colors cursor-pointer">+</button>

        <button onClick={() => handleNumber('1')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">1</button>
        <button onClick={() => handleNumber('2')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">2</button>
        <button onClick={() => handleNumber('3')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">3</button>
        <button onClick={calculate} className="p-2.5 bg-[#0f2942] text-amber-300 rounded-lg font-extrabold row-span-2 hover:bg-[#163d66] transition-colors shadow-sm cursor-pointer">=</button>

        <button onClick={() => handleNumber('0')} className="p-2.5 col-span-2 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">0</button>
        <button onClick={() => handleNumber('.')} className="p-2.5 bg-white text-slate-800 rounded-lg font-bold border border-slate-200 shadow-2xs hover:bg-slate-50 transition-colors cursor-pointer">.</button>
      </div>

      <div className="bg-[#0f2942] px-3 py-2 text-center border-t border-slate-700/60">
        <span className="text-[10px] text-sky-200 font-mono font-semibold uppercase tracking-wider">Alt+C Toggle · Esc Close</span>
      </div>
    </div>
  );
}
