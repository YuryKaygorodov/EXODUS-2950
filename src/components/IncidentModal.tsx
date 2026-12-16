import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ActiveIncident } from '../types/game';

interface IncidentModalProps {
  incident: ActiveIncident;
  onResolve: (optionId: string) => void;
}

export const IncidentModal: React.FC<IncidentModalProps> = ({ incident, onResolve }) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#0b1018] border border-[#f59e0b] p-5 flex flex-col gap-4">
        <div className="flex items-start gap-3 border-b border-[#1c273a] pb-3">
          <AlertTriangle className="w-5 h-5 text-[#f59e0b] shrink-0 mt-0.5" />
          <div>
            <div className="text-[11px] text-[#f59e0b] font-semibold">
              НЕШТАТНАЯ ТЕХНИЧЕСКАЯ СИТУАЦИЯ · СИМУЛЯЦИЯ НА ПАУЗЕ
            </div>
            <h2 className="text-base font-semibold text-white mt-0.5">{incident.title}</h2>
            <div className="text-[11px] text-[#7c8ea6] mt-1">{incident.telemetryNote}</div>
          </div>
        </div>

        <p className="text-xs text-[#cbd5e1] font-sans-tech leading-relaxed">{incident.description}</p>

        <div className="flex flex-col gap-2">
          {incident.options.map((opt) => (
            <button
              key={opt.id}
              onClick={() => onResolve(opt.id)}
              disabled={opt.disabled}
              className="text-left p-3 bg-[#06090f] border border-[#24344d] hover:border-[#38bdf8] hover:bg-[#0a1626] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#f1f5f9]">
                <span>{opt.label}</span>
                <span className="text-[#f59e0b] font-medium">{opt.costHint}</span>
              </div>
              <div className="text-[11px] text-[#8ba0bc] font-sans-tech mt-1">{opt.detail}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
