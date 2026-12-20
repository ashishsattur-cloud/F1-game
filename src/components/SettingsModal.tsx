import { useEffect } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Gamepad2,
  Settings,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AssistSettings, GraphicsQualityPreset } from '../types/game';

interface SettingsModalProps {
  open: boolean;
  assists: AssistSettings;
  isGuest: boolean;
  onClose: () => void;
  onUpdateAssists: (next: AssistSettings) => void;
  onOpenTutorialNow: () => void;
  onOpenFullControls: () => void;
  onOpenDeleteAccount: () => void;
}

const QUALITY_OPTIONS: { value: GraphicsQualityPreset; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Med' },
  { value: 'low', label: 'Low' },
];

export default function SettingsModal({
  open,
  assists,
  isGuest,
  onClose,
  onUpdateAssists,
  onOpenTutorialNow,
  onOpenFullControls,
  onOpenDeleteAccount,
}: SettingsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const tutorialEnabled = assists.showTutorialOnLogin !== false;
  const volumePercent = Math.round(Math.max(0, Math.min(1, assists.audioVolume)) * 100);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B0D11]/85 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="paddock-settings-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] bg-[#131720] border border-white/15 rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0E1219] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Settings className="w-4 h-4 text-[#E10600] shrink-0" />
            <h2
              id="paddock-settings-title"
              className="font-display text-lg font-bold tracking-wider uppercase text-white"
            >
              Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="w-8 h-8 rounded-md bg-[#1B202C] hover:bg-[#252c3b] border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Driver Tutorial */}
          <section className="space-y-3">
            <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-slate-400">
              Driver Tutorial
            </div>

            <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">
                    Show tutorial on next login
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    Automatically turns off after being shown once. Re-enable anytime to see it
                    again next time you sign in.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={tutorialEnabled}
                  onClick={() =>
                    onUpdateAssists({
                      ...assists,
                      showTutorialOnLogin: !tutorialEnabled,
                    })
                  }
                  className={`relative w-12 h-6 rounded-full border transition-colors shrink-0 mt-0.5 cursor-pointer ${
                    tutorialEnabled
                      ? 'bg-emerald-600/80 border-emerald-400/60'
                      : 'bg-[#1B202C] border-white/15'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                      tutorialEnabled ? 'translate-x-[25px]' : 'translate-x-[2px]'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-2 border-t border-white/8 flex items-center justify-between gap-3">
                <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  Status:{' '}
                  <span className={tutorialEnabled ? 'text-emerald-400' : 'text-slate-300'}>
                    {tutorialEnabled ? 'Armed for next login' : 'Disabled'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTutorialNow();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-cyan-300 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Open Tutorial Now
                </button>
              </div>
            </div>
          </section>

          {/* Audio & Display */}
          <section className="space-y-3 pt-1 border-t border-white/8">
            <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-slate-400 pt-2">
              Audio &amp; Display
            </div>

            <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  {assists.muted ? (
                    <VolumeX className="w-4 h-4 text-slate-400" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-cyan-300" />
                  )}
                  <span>Master Audio</span>
                </div>

                <button
                  type="button"
                  onClick={() => onUpdateAssists({ ...assists, muted: !assists.muted })}
                  className={`px-3 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                    assists.muted
                      ? 'bg-[#1B202C] border-white/15 text-slate-400 hover:text-white'
                      : 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200'
                  }`}
                >
                  {assists.muted ? 'Muted' : 'Sound On'}
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Volume</span>
                  <span className="font-mono text-white tabular-nums">{volumePercent}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volumePercent}
                  onChange={(e) =>
                    onUpdateAssists({
                      ...assists,
                      audioVolume: Number(e.target.value) / 100,
                      muted: Number(e.target.value) === 0 ? true : assists.muted,
                    })
                  }
                  className="w-full accent-[#E10600] cursor-pointer"
                />
              </div>

              <div className="space-y-1.5 pt-2 border-t border-white/8">
                <div className="text-[11px] text-slate-400">Graphics Quality</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {QUALITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        onUpdateAssists({
                          ...assists,
                          graphicsQuality: opt.value,
                        })
                      }
                      className={`py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                        assists.graphicsQuality === opt.value
                          ? 'bg-[#E10600] border-[#E10600] text-white'
                          : 'bg-[#131720] border-white/12 text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullControls();
                }}
                className="w-full py-2 px-3 rounded-md bg-[#131720] hover:bg-[#1B202C] border border-white/12 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Gamepad2 className="w-3.5 h-3.5 text-cyan-300" />
                Full Controls &amp; Assists Calibration
              </button>
            </div>
          </section>

          {/* Account & Danger Zone */}
          <section className="space-y-3 pt-1 border-t border-white/8">
            <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-red-400 pt-2">
              Account &amp; Danger Zone
            </div>

            {isGuest ? (
              <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 text-[11px] text-slate-400 leading-relaxed">
                You are currently racing in Guest Mode. Account deletion is available when signed in
                with a driver profile.
              </div>
            ) : (
              <div className="bg-[#0B0D11] border border-red-500/30 rounded-lg p-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-red-400">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Delete Account
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    Permanently delete your login, career save, friends, and leaderboard times.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDeleteAccount();
                  }}
                  className="px-3.5 py-2 text-xs font-semibold bg-red-600/15 hover:bg-red-600/25 border border-red-500/40 rounded-md text-red-300 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Account
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
