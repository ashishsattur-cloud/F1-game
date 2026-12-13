import { useState } from 'react';
import {
  AssistSettings,
  CareerState,
  RaceLaunchConfig,
  TelemetrySnapshot,
} from './types/game';
import {
  applyRaceResultToCareer,
  createNewCareer,
  getUpgradeMultipliers,
  loadAssists,
  loadCareer,
  saveAssists,
  saveCareer,
} from './store/careerStore';
import PaddockHub from './components/PaddockHub';
import RaceHUD from './components/RaceHUD';

export default function App() {
  const [career, setCareer] = useState<CareerState>(() => loadCareer());
  const [assists, setAssists] = useState<AssistSettings>(() => loadAssists());
  const [activeRace, setActiveRace] = useState<RaceLaunchConfig | null>(null);
  const [raceSessionKey, setRaceSessionKey] = useState(0);
  const [lastCareerPayout, setLastCareerPayout] = useState<{
    creditsEarned: number;
    pointsEarned: number;
    targetMet: boolean;
    fastestLapBonus: boolean;
  } | null>(null);

  const handleUpdateCareer = (next: CareerState) => {
    setCareer(next);
    saveCareer(next);
  };

  const handleResetCareer = () => {
    const fresh = createNewCareer();
    setCareer(fresh);
    saveCareer(fresh);
  };

  const handleUpdateAssists = (next: AssistSettings) => {
    setAssists(next);
    saveAssists(next);
  };

  const handleRaceFinished = (snap: TelemetrySnapshot) => {
    if (!activeRace) return;
    if (activeRace.mode === 'career_race') {
      const res = applyRaceResultToCareer(
        career,
        activeRace.circuitId,
        snap.standings,
        snap.bestLapTime,
        snap.weatherPhase,
        snap.fastestLapDriverId
      );
      setCareer(res.updated);
      setLastCareerPayout({
        creditsEarned: res.creditsEarned,
        pointsEarned: res.pointsEarned,
        targetMet: res.targetMet,
        fastestLapBonus: res.fastestLapBonus,
      });
    } else if (snap.bestLapTime !== null) {
      const prev = career.bestLapsByCircuit[activeRace.circuitId];
      if (prev === undefined || snap.bestLapTime < prev) {
        const updated: CareerState = {
          ...career,
          bestLapsByCircuit: {
            ...career.bestLapsByCircuit,
            [activeRace.circuitId]: snap.bestLapTime,
          },
        };
        setCareer(updated);
        saveCareer(updated);
      }
    }
  };

  const handleExitRace = () => {
    setActiveRace(null);
  };

  if (activeRace) {
    const upgrades = getUpgradeMultipliers(career, activeRace.mode === 'career_race');
    return (
      <RaceHUD
        key={raceSessionKey}
        config={activeRace}
        upgrades={upgrades}
        assists={assists}
        onUpdateAssists={handleUpdateAssists}
        onRaceFinished={handleRaceFinished}
        onRestartRace={() => setRaceSessionKey((k) => k + 1)}
        onExitToPaddock={handleExitRace}
      />
    );
  }

  return (
    <div className="relative w-full h-full">
      <PaddockHub
        career={career}
        assists={assists}
        onUpdateAssists={handleUpdateAssists}
        onUpdateCareer={handleUpdateCareer}
        onResetCareer={handleResetCareer}
        onLaunchRace={(cfg) => {
          setLastCareerPayout(null);
          setActiveRace(cfg);
        }}
      />

      {lastCareerPayout && (
        <div className="fixed bottom-6 right-6 z-40 bg-[#131720] border border-emerald-500/40 rounded-lg px-4 py-3 shadow-xl flex items-center gap-4 text-xs">
          <div>
            <div className="font-display font-bold text-white">
              Championship Payout · +{lastCareerPayout.pointsEarned} PTS{lastCareerPayout.fastestLapBonus ? ' (incl. +1 FL)' : ''} · +{lastCareerPayout.creditsEarned.toLocaleString()} CR
            </div>
            <div className="text-slate-400">
              {lastCareerPayout.targetMet
                ? 'Contract target met (+1,200 CR bonus)'
                : 'Race completed · Championship standings updated'}
            </div>
          </div>
          <button
            onClick={() => setLastCareerPayout(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
