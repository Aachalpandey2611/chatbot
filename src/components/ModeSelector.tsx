import React, { useState, useEffect, useRef } from "react";

export type ChatMode = "auto" | "beginner" | "developer" | "interview";

interface ModeSelectorProps {
  mode: ChatMode;
  onChange: (mode: ChatMode) => void;
}

const MODE_LABELS: { value: ChatMode; label: string; description: string }[] = [
  { value: "auto", label: "Auto", description: "Let Nexus pick the right depth" },
  { value: "beginner", label: "Beginner", description: "Very simple, non-technical language" },
  { value: "developer", label: "Developer", description: "Detailed technical explanations" },
  { value: "interview", label: "Interview", description: "Concise, structured, interview-style" },
];

export const ModeSelector: React.FC<ModeSelectorProps> = ({ mode, onChange }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const current = MODE_LABELS.find((m) => m.value === mode) ?? MODE_LABELS[0];

  return (
    <div ref={containerRef} className="relative text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5 border border-white/15 text-white/80 hover:bg-white/10 hover:border-white/30 transition-colors"
      >
        <span className="uppercase tracking-wide text-[10px] text-white/40">Mode</span>
        <span className="text-xs font-medium text-white">{current.label}</span>
        <span className="text-[8px] text-white/40">▼</span>
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-60 rounded-xl bg-[#0b0b0f] border border-white/10 shadow-xl z-50 overflow-hidden">
          {MODE_LABELS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => {
                onChange(item.value);
                setOpen(false);
              }}
              className={`w-full text-left px-3 py-2.5 text-xs transition-colors ${
                item.value === mode
                  ? "bg-indigo-600/40 text-white"
                  : "bg-transparent text-white/80 hover:bg-white/5"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium">{item.label}</span>
                {item.value === mode && (
                  <span className="text-[10px] uppercase text-indigo-300">Active</span>
                )}
              </div>
              <p className="mt-0.5 text-[10px] text-white/40">{item.description}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default ModeSelector;
