import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { auth } from './firebase';
import {
  AssistSettings,
  CareerRaceRecord,
  CareerState,
  CircuitId,
  CloudAccountMeta,
  DriverPerformanceSummary,
  PendingQualiGrid,
  PublicDriverProfile,
  RaceLaunchConfig,
  TelemetrySnapshot,
  TireCompound,
} from './types/game';
import { FriendSnapshot, FriendshipDoc, RoomInviteDoc } from './types/multiplayer';
import { CIRCUITS } from './data/teamsAndCircuits';
import {
  applyRaceResultToCareer,
  clearLocalDriverData,
  createNewCareer,
  getUpgradeMultipliers,
  loadAssists,
  loadCareer,
  loadPendingQualiGrid,
  sanitizeDriverCode,
  saveAssists,
  saveCareer,
  savePendingQualiGrid,
  sanitizeCareerTotals,
} from './store/careerStore';
import {
  evaluateCareerStateAchievements,
  evaluatePostRaceAchievements,
} from './data/achievements';
import {
  acceptFriendRequest,
  cleanupExpiredMultiplayerResults,
  deleteDriverAccountAndData,
  fetchFriendDriverProfiles,
  hydrateUserAccountAndCareer,
  isCircuitRecordBroken,
  removeFriendship,
  respondToRoomInvite,
  sendFriendRequest,
  subscribeToFriendships,
  subscribeToPendingInvites,
  syncCareerToCloud,
  updateDriverPresence,
} from './store/cloudCareer';
import { multiplayerClient } from './store/multiplayerClient';
import LoginScreen from './components/LoginScreen';
import PaddockHub, { HubTab } from './components/PaddockHub';
import RaceHUD from './components/RaceHUD';
import GamepadUINavigator from './components/GamepadUINavigator';
import { useFullscreen } from './utils/fullscreen';

const GUEST_SESSION_KEY = 'apex_gp_guest_mode_v1';

export default function App() {
  useFullscreen(true);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isGuestMode, setIsGuestMode] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(GUEST_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [hydratingAccount, setHydratingAccount] = useState(false);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [accountMeta, setAccountMeta] = useState<CloudAccountMeta | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'synced' | 'saving' | 'error'>('synced');

  const [career, setCareer] = useState<CareerState>(() => loadCareer());
  const [assists, setAssists] = useState<AssistSettings>(() => loadAssists());
  const [activeRace, setActiveRace] = useState<RaceLaunchConfig | null>(null);
  const [raceSessionKey, setRaceSessionKey] = useState(0);
  const [pendingInvites, setPendingInvites] = useState<RoomInviteDoc[]>([]);
  const [friendships, setFriendships] = useState<FriendshipDoc[]>([]);
  const [friendProfiles, setFriendProfiles] = useState<Record<string, PublicDriverProfile>>({});
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [paddockTab, setPaddockTab] = useState<HubTab | undefined>(undefined);
  const [currentHubTab, setCurrentHubTab] = useState<HubTab>('quick_gp');
  const [pendingQualiGrid, setPendingQualiGrid] = useState<PendingQualiGrid | null>(() =>
    loadPendingQualiGrid()
  );
  const [lastCareerPayout, setLastCareerPayout] = useState<{
    creditsEarned: number;
    pointsEarned: number;
    targetMet: boolean;
    fastestLapBonus: boolean;
    beatRival: boolean;
    rivalCode: string | null;
    seasonCompleted: boolean;
    performance: DriverPerformanceSummary;
    unlockedOffers: Array<{ teamId: string; teamName: string; shortName: string; tier: 1 | 2 | 3 }>;
  } | null>(null);
  const [recordNotice, setRecordNotice] = useState<{ title: string; detail: string } | null>(null);

  const pendingSignupNameRef = useRef<string | undefined>(undefined);
  const assistsDebounceRef = useRef<number | null>(null);
  const careerDebounceRef = useRef<number | null>(null);
  const lastFriendFetchRef = useRef<{ uidKey: string; fetchedAtMs: number }>({
    uidKey: '',
    fetchedAtMs: 0,
  });
  const careerRef = useRef(career);
  careerRef.current = career;
  const assistsRef = useRef(assists);
  assistsRef.current = assists;
  const accountMetaRef = useRef(accountMeta);
  accountMetaRef.current = accountMeta;
  const activeRaceRef = useRef(activeRace);
  activeRaceRef.current = activeRace;

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setAccountMeta(null);
        setActiveRace(null);
        setLastCareerPayout(null);
        setPendingInvites([]);
        setFriendships([]);
        setFriendProfiles({});
        setPaddockTab(undefined);
        setHydratingAccount(false);
        setHydrationError(null);
        lastFriendFetchRef.current = { uidKey: '', fetchedAtMs: 0 };
        multiplayerClient.disconnect();
        return;
      }

      // Authenticated user exits guest mode
      setIsGuestMode(false);
      try {
        sessionStorage.removeItem(GUEST_SESSION_KEY);
      } catch {
        // Ignore
      }

      setHydratingAccount(true);
      setHydrationError(null);
      try {
        const preferredName = pendingSignupNameRef.current;
        pendingSignupNameRef.current = undefined;
        const hydrated = await hydrateUserAccountAndCareer(user, preferredName);
        if (!active) return;
        setAccountMeta(hydrated.accountMeta);
        setCareer(hydrated.career);
        setAssists(hydrated.assists);
        saveCareer(hydrated.career);
        saveAssists(hydrated.assists);
        setCloudSyncStatus('synced');
        void updateDriverPresence(
          hydrated.accountMeta.uid,
          document.hidden ? 'idle' : 'in_paddock',
          true
        );
        void cleanupExpiredMultiplayerResults(hydrated.accountMeta.uid);
      } catch (err) {
        if (!active) return;
        setHydrationError(
          err instanceof Error ? err.message : 'Unable to load your driver cloud profile.'
        );
      } finally {
        if (active) setHydratingAccount(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
      if (assistsDebounceRef.current !== null) {
        window.clearTimeout(assistsDebounceRef.current);
      }
      if (careerDebounceRef.current !== null) {
        window.clearTimeout(careerDebounceRef.current);
      }
    };
  }, []);

  const persistCloudSnapshot = useCallback(
    async (
      nextCareer: CareerState,
      nextAssists: AssistSettings,
      onlineStatus: 'idle' | 'in_paddock' | 'in_race' = 'in_paddock',
      options?: {
        newRaceRecord?: CareerRaceRecord;
        leaderboardBest?: { circuitId: CircuitId; bestLapSec: number };
      }
    ) => {
      const meta = accountMetaRef.current;
      if (!meta) return;
      setCloudSyncStatus('saving');
      try {
        const effectiveStatus = document.hidden ? 'idle' : onlineStatus;
        await syncCareerToCloud(
          meta.uid,
          meta.friendCode,
          nextCareer,
          nextAssists,
          effectiveStatus,
          options
        );
        setCloudSyncStatus('synced');
      } catch (err) {
        console.error('Cloud career sync failed:', err);
        setCloudSyncStatus('error');
      }
    },
    []
  );

  // Sync authenticated driver profile with the multiplayer client (disabled in Guest Mode)
  useEffect(() => {
    if (!firebaseUser || !accountMeta) {
      multiplayerClient.disconnect();
      return;
    }
    multiplayerClient.updateIdentity(firebaseUser, {
      driverName: career.driverName,
      driverCode: career.driverCode,
      driverNumber: career.driverNumber,
      friendCode: accountMeta.friendCode,
      teamId: career.teamId,
    });
  }, [
    firebaseUser,
    accountMeta,
    career.driverName,
    career.driverCode,
    career.driverNumber,
    career.teamId,
  ]);

  // Listen to live room invites addressed to this driver (only when signed in)
  useEffect(() => {
    if (!accountMeta?.uid) {
      setPendingInvites([]);
      return;
    }
    return subscribeToPendingInvites(accountMeta.uid, setPendingInvites);
  }, [accountMeta?.uid]);

  // Listen to saved friendships and incoming/outgoing friend requests (only when signed in)
  useEffect(() => {
    if (!accountMeta?.uid) {
      setFriendships([]);
      setFriendProfiles({});
      return;
    }
    return subscribeToFriendships(accountMeta.uid, setFriendships);
  }, [accountMeta?.uid]);

  // Accurate Online / Offline Presence: mark idle on tab hide, close, or paddock AFK; heartbeat every 60s while active
  useEffect(() => {
    const uid = accountMeta?.uid;
    if (!uid || deletingAccount) return;

    const AFK_IDLE_MS = 3 * 60 * 1000;
    let lastActivityMs = Date.now();
    let lastSentStatus: 'idle' | 'in_paddock' | 'in_race' | null = null;

    const getActiveStatus = (): 'in_race' | 'in_paddock' =>
      activeRaceRef.current ? 'in_race' : 'in_paddock';

    const computeDesiredStatus = (): 'idle' | 'in_paddock' | 'in_race' => {
      if (document.hidden) return 'idle';
      if (activeRaceRef.current) return 'in_race';
      if (Date.now() - lastActivityMs >= AFK_IDLE_MS) return 'idle';
      return 'in_paddock';
    };

    const sendStatus = (status: 'idle' | 'in_paddock' | 'in_race', force = false) => {
      if (!force && lastSentStatus === status) return;
      lastSentStatus = status;
      void updateDriverPresence(uid, status, true);
    };

    const handleUserActivity = () => {
      const now = Date.now();
      const wasIdle = !document.hidden && !activeRaceRef.current && now - lastActivityMs >= AFK_IDLE_MS;
      lastActivityMs = now;
      if (!document.hidden && (wasIdle || lastSentStatus === 'idle')) {
        sendStatus(getActiveStatus());
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        sendStatus('idle', true);
      } else {
        lastActivityMs = Date.now();
        sendStatus(getActiveStatus(), true);
      }
    };

    const handlePageHide = () => {
      sendStatus('idle', true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });
    window.addEventListener('wheel', handleUserActivity, { passive: true });

    // Gentle 60-second heartbeat ONLY while tab is visible and driver is actively playing
    const heartbeat = window.setInterval(() => {
      const desired = computeDesiredStatus();
      if (desired === 'idle') {
        sendStatus('idle', false);
      } else {
        sendStatus(desired, true);
      }
    }, 60_000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      window.removeEventListener('pointerdown', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
      window.removeEventListener('wheel', handleUserActivity);
      window.clearInterval(heartbeat);
    };
  }, [accountMeta?.uid, deletingAccount]);

  // Fetch accepted friend profiles ONLY while viewing Multiplayer or Driver Profile tabs (60s cache TTL)
  useEffect(() => {
    const myUid = accountMeta?.uid;
    if (!myUid) return;
    if (activeRace) return;
    if (currentHubTab !== 'multiplayer' && currentHubTab !== 'profile') return;

    const friendUids = friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => f.memberUids.find((u) => u !== myUid) ?? '')
      .filter(Boolean)
      .sort();

    if (friendUids.length === 0) {
      setFriendProfiles({});
      lastFriendFetchRef.current = { uidKey: '', fetchedAtMs: 0 };
      return;
    }

    const uidKey = friendUids.join(',');
    let active = true;

    const loadProfiles = async (force = false) => {
      if (document.hidden) return;
      const now = Date.now();
      const cached = lastFriendFetchRef.current;
      if (!force && cached.uidKey === uidKey && now - cached.fetchedAtMs < 60_000) {
        return;
      }
      lastFriendFetchRef.current = { uidKey, fetchedAtMs: now };
      const map = await fetchFriendDriverProfiles(friendUids);
      if (active) setFriendProfiles(map);
    };

    const handleVisibilityRefresh = () => {
      if (!document.hidden && Date.now() - lastFriendFetchRef.current.fetchedAtMs > 20_000) {
        void loadProfiles(true);
      }
    };

    void loadProfiles(lastFriendFetchRef.current.uidKey !== uidKey);
    const timer = window.setInterval(() => {
      void loadProfiles(true);
    }, 60_000);
    document.addEventListener('visibilitychange', handleVisibilityRefresh);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityRefresh);
    };
  }, [accountMeta?.uid, friendships, currentHubTab, activeRace]);

  // Launch 3D multiplayer race automatically when the room host starts the session
  useEffect(() => {
    return multiplayerClient.subscribe({
      onRaceStart: (payload) => {
        const myUid = accountMetaRef.current?.uid;
        const myEntry = payload.gridOrder.find((g) => g.uid === myUid);
        const launchCfg: RaceLaunchConfig = {
          mode: 'multiplayer_race',
          circuitId: payload.room.settings.circuitId,
          teamId: myEntry?.teamId ?? careerRef.current.teamId,
          laps: payload.room.settings.laps,
          weatherPreset: payload.room.settings.weatherPreset,
          startingCompound: myEntry?.startingCompound ?? 'medium',
          gridStartPosition: myEntry?.gridSlot ?? 1,
          driverName: myEntry?.name ?? careerRef.current.driverName,
          driverCode: myEntry?.code ?? careerRef.current.driverCode,
          driverNumber: myEntry?.number ?? careerRef.current.driverNumber,
          multiplayer: payload,
        };
        setLastCareerPayout(null);
        setRaceSessionKey((k) => k + 1);
        setActiveRace(launchCfg);
        if (myUid) {
          void updateDriverPresence(myUid, 'in_race', true);
        }
      },
      onRaceWatch: (payload) => {
        const myUid = accountMetaRef.current?.uid;
        const myEntry = payload.gridOrder.find((g) => g.uid === myUid);
        const watchCfg: RaceLaunchConfig = {
          mode: 'multiplayer_race',
          circuitId: payload.room.settings.circuitId,
          teamId: myEntry?.teamId ?? careerRef.current.teamId,
          laps: payload.room.settings.laps,
          weatherPreset: payload.room.settings.weatherPreset,
          startingCompound: myEntry?.startingCompound ?? 'medium',
          gridStartPosition: myEntry?.gridSlot ?? 1,
          driverName: myEntry?.name ?? careerRef.current.driverName,
          driverCode: myEntry?.code ?? careerRef.current.driverCode,
          driverNumber: myEntry?.number ?? careerRef.current.driverNumber,
          multiplayer: payload,
          spectateOnly: true,
        };
        setLastCareerPayout(null);
        setRaceSessionKey((k) => k + 1);
        setActiveRace(watchCfg);
      },
    });
  }, []);

  const handleEnterGuestMode = () => {
    setCareer(loadCareer());
    setAssists(loadAssists());
    setIsGuestMode(true);
    try {
      sessionStorage.setItem(GUEST_SESSION_KEY, '1');
    } catch {
      // Ignore
    }
  };

  const handleExitGuestToLogin = () => {
    setActiveRace(null);
    setIsGuestMode(false);
    try {
      sessionStorage.removeItem(GUEST_SESSION_KEY);
    } catch {
      // Ignore
    }
  };

  const handleUpdateCareer = (next: CareerState) => {
    const unlockedIds = evaluateCareerStateAchievements(next, next.achievements);
    let finalNext = next;
    if (unlockedIds.length > 0) {
      const now = Date.now();
      const nextAch = { ...next.achievements };
      for (const id of unlockedIds) {
        if (!nextAch[id]) nextAch[id] = now;
      }
      finalNext = { ...next, achievements: nextAch };
    }
    setCareer(finalNext);
    saveCareer(finalNext);
    if (!accountMetaRef.current) return;
    if (careerDebounceRef.current !== null) {
      window.clearTimeout(careerDebounceRef.current);
    }
    setCloudSyncStatus('saving');
    careerDebounceRef.current = window.setTimeout(() => {
      careerDebounceRef.current = null;
      void persistCloudSnapshot(
        finalNext,
        assistsRef.current,
        activeRaceRef.current ? 'in_race' : 'in_paddock'
      );
    }, 1800);
  };

  const handleUnlockAchievements = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const prev = careerRef.current;
    const now = Date.now();
    let changed = false;
    const nextAch = { ...prev.achievements };
    for (const id of ids) {
      if (!nextAch[id]) {
        nextAch[id] = now;
        changed = true;
      }
    }
    if (!changed) return;
    const updated: CareerState = { ...prev, achievements: nextAch };
    careerRef.current = updated;
    setCareer(updated);
    saveCareer(updated);
    if (!accountMetaRef.current) return;
    if (careerDebounceRef.current !== null) {
      window.clearTimeout(careerDebounceRef.current);
    }
    setCloudSyncStatus('saving');
    careerDebounceRef.current = window.setTimeout(() => {
      careerDebounceRef.current = null;
      void persistCloudSnapshot(
        careerRef.current,
        assistsRef.current,
        activeRaceRef.current ? 'in_race' : 'in_paddock'
      );
    }, 1200);
  }, [persistCloudSnapshot]);

  const handleResetCareer = () => {
    const cleanName = careerRef.current.driverName || accountMeta?.displayName || 'Alex Mercer';
    const cleanCode = sanitizeDriverCode(careerRef.current.driverCode || cleanName.slice(0, 3));
    const fresh = createNewCareer(cleanName, cleanCode, careerRef.current.driverNumber);
    // Preserve custom engineering & earned achievements across career season reset
    const preserved: CareerState = {
      ...fresh,
      achievements: careerRef.current.achievements,
      teamAdminConfig: careerRef.current.teamAdminConfig,
    };
    setCareer(preserved);
    saveCareer(preserved);
    if (!accountMetaRef.current) return;
    if (careerDebounceRef.current !== null) {
      window.clearTimeout(careerDebounceRef.current);
      careerDebounceRef.current = null;
    }
    void persistCloudSnapshot(preserved, assistsRef.current, 'in_paddock');
  };

  const handleUpdateAssists = (next: AssistSettings) => {
    setAssists(next);
    saveAssists(next);
    if (!accountMetaRef.current) return;
    if (assistsDebounceRef.current !== null) {
      window.clearTimeout(assistsDebounceRef.current);
    }
    assistsDebounceRef.current = window.setTimeout(() => {
      assistsDebounceRef.current = null;
      void persistCloudSnapshot(
        careerRef.current,
        next,
        activeRaceRef.current ? 'in_race' : 'in_paddock'
      );
    }, 1800);
  };

  const handleRaceFinished = (snap: TelemetrySnapshot) => {
    if (!activeRace) return;
    if (activeRace.mode === 'qualifying') {
      const targetMode = activeRace.weekendTarget ?? 'quick_race';
      const playerGrid = snap.qualifyingGrid?.find((g) => g.isPlayer);
      const gridPos = playerGrid?.position ?? snap.position ?? 10;
      const poleLapSec = snap.qualifyingGrid?.[0]?.lapTimeSec ?? null;
      const nextGrid: PendingQualiGrid = {
        mode: targetMode,
        circuitId: activeRace.circuitId,
        roundIndex: targetMode === 'career_race' ? careerRef.current.roundIndex : undefined,
        season: targetMode === 'career_race' ? careerRef.current.season : undefined,
        gridPosition: Math.max(1, Math.min(10, gridPos)),
        bestLapSec: snap.bestLapTime,
        poleLapSec,
      };
      setPendingQualiGrid(nextGrid);
      savePendingQualiGrid(nextGrid);
    }

    if (activeRace.mode === 'career_race') {
      const prevCircuitBest = careerRef.current.bestLapsByCircuit[activeRace.circuitId];
      const res = applyRaceResultToCareer(
        careerRef.current,
        activeRace.circuitId,
        snap.standings,
        snap.bestLapTime,
        snap.weatherPhase,
        snap.fastestLapDriverId,
        activeRace.gridStartPosition,
        {
          penaltiesSec: snap.penaltiesSec,
          overtakesCount: snap.overtakesCount,
          analytics: snap.analytics,
        }
      );
      if (pendingQualiGrid?.mode === 'career_race') {
        setPendingQualiGrid(null);
        savePendingQualiGrid(null);
      }
      let finalCareer = res.updated;
      const postUnlocked = evaluatePostRaceAchievements(
        snap,
        activeRace,
        finalCareer,
        finalCareer.achievements
      );
      if (postUnlocked.length > 0) {
        const now = Date.now();
        const nextAch = { ...finalCareer.achievements };
        for (const def of postUnlocked) {
          if (!nextAch[def.id]) nextAch[def.id] = now;
        }
        finalCareer = { ...finalCareer, achievements: nextAch };
        saveCareer(finalCareer);
      }
      setCareer(finalCareer);
      setLastCareerPayout({
        creditsEarned: res.creditsEarned,
        pointsEarned: res.pointsEarned,
        targetMet: res.targetMet,
        fastestLapBonus: res.fastestLapBonus,
        beatRival: res.beatRival,
        rivalCode: res.rivalCode,
        seasonCompleted: res.seasonCompleted,
        performance: res.performance,
        unlockedOffers: res.unlockedOffers,
      });
      if (accountMetaRef.current) {
        if (careerDebounceRef.current !== null) {
          window.clearTimeout(careerDebounceRef.current);
          careerDebounceRef.current = null;
        }
        const nextCircuitBest = finalCareer.bestLapsByCircuit[activeRace.circuitId];
        const pbImproved =
          typeof nextCircuitBest === 'number' &&
          (prevCircuitBest === undefined || nextCircuitBest < prevCircuitBest);
        void persistCloudSnapshot(finalCareer, assistsRef.current, 'in_paddock', {
          newRaceRecord: finalCareer.raceHistory[0],
          leaderboardBest: pbImproved
            ? { circuitId: activeRace.circuitId, bestLapSec: nextCircuitBest }
            : undefined,
        });
      }
    } else {
      if (
        activeRace.mode === 'quick_race' &&
        pendingQualiGrid?.mode === 'quick_race' &&
        pendingQualiGrid.circuitId === activeRace.circuitId
      ) {
        setPendingQualiGrid(null);
        savePendingQualiGrid(null);
      }
      let updated = careerRef.current;
      let changed = false;
      let leaderboardBest: { circuitId: CircuitId; bestLapSec: number } | undefined;
      const isMpRace = activeRace.mode === 'multiplayer_race';
      let pbBroken = false;
      if (snap.bestLapTime !== null && activeRace.mode !== 'test_drive') {
        const prev = updated.bestLapsByCircuit[activeRace.circuitId];
        if (prev === undefined || snap.bestLapTime < prev) {
          updated = {
            ...updated,
            bestLapsByCircuit: {
              ...updated.bestLapsByCircuit,
              [activeRace.circuitId]: snap.bestLapTime,
            },
          };
          changed = true;
          pbBroken = true;
          leaderboardBest = { circuitId: activeRace.circuitId, bestLapSec: snap.bestLapTime };
        }
      }
      if (isMpRace) {
        const playerStanding = snap.standings.find((s) => s.isPlayer);
        const mpRetired = Boolean(playerStanding?.retired);
        const mpPos = playerStanding?.position ?? snap.position ?? 10;
        const totals = sanitizeCareerTotals(updated.careerTotals, updated);
        updated = {
          ...updated,
          careerTotals: {
            ...totals,
            races: totals.races + 1,
            wins: totals.wins + (!mpRetired && mpPos === 1 ? 1 : 0),
            podiums: totals.podiums + (!mpRetired && mpPos <= 3 ? 1 : 0),
          },
        };
        changed = true;
      }
      const postUnlocked = evaluatePostRaceAchievements(
        snap,
        activeRace,
        updated,
        updated.achievements
      );
      if (postUnlocked.length > 0) {
        const now = Date.now();
        const nextAch = { ...updated.achievements };
        for (const def of postUnlocked) {
          if (!nextAch[def.id]) nextAch[def.id] = now;
        }
        updated = { ...updated, achievements: nextAch };
        changed = true;
      }
      if (changed) {
        setCareer(updated);
        saveCareer(updated);
        const capturedPb = leaderboardBest;
        if (accountMetaRef.current) {
          if (isMpRace && capturedPb) {
            void isCircuitRecordBroken(capturedPb.circuitId, capturedPb.bestLapSec).then(
              (isCircuitRec) => {
                setRecordNotice({
                  title: isCircuitRec
                    ? 'New Circuit Record Saved'
                    : 'New Personal Best Saved',
                  detail: `${CIRCUITS[capturedPb.circuitId].name} · ${capturedPb.bestLapSec.toFixed(3)}s saved permanently (match result expires in 7d).`,
                });
              }
            );
          } else if (isMpRace && postUnlocked.length > 0) {
            setRecordNotice({
              title: 'Milestone Saved Permanently',
              detail: `Unlocked ${postUnlocked.map((a) => a.title).join(', ')} (match result expires in 7d).`,
            });
          } else if (isMpRace && pbBroken && capturedPb) {
            setRecordNotice({
              title: 'New Personal Best Saved',
              detail: `${CIRCUITS[capturedPb.circuitId].name} · ${capturedPb.bestLapSec.toFixed(3)}s saved permanently.`,
            });
          }
          void persistCloudSnapshot(updated, assistsRef.current, 'in_paddock', {
            leaderboardBest,
          });
        } else if (isMpRace && pbBroken && capturedPb) {
          setRecordNotice({
            title: 'New Personal Best Saved',
            detail: `${CIRCUITS[capturedPb.circuitId].name} · ${capturedPb.bestLapSec.toFixed(3)}s saved locally.`,
          });
        }
      }
    }
  };

  const handleAcceptInvite = (
    invite: RoomInviteDoc,
    startingCompound: TireCompound = 'medium'
  ) => {
    const meta = accountMetaRef.current;
    if (!meta) return;
    void respondToRoomInvite(meta.uid, invite.inviteId, 'accepted');
    multiplayerClient.updatePlayer({
      teamId: careerRef.current.teamId,
      startingCompound,
      driverName: careerRef.current.driverName,
      driverCode: careerRef.current.driverCode,
      driverNumber: careerRef.current.driverNumber,
    });
    multiplayerClient.joinRoom(invite.roomCode, startingCompound);
    setPaddockTab('multiplayer');
  };

  const handleDeclineInvite = (invite: RoomInviteDoc) => {
    const meta = accountMetaRef.current;
    if (!meta) return;
    void respondToRoomInvite(meta.uid, invite.inviteId, 'declined');
  };

  const handleSendFriendRequest = async (target: FriendSnapshot) => {
    const meta = accountMetaRef.current;
    if (!meta) {
      return { ok: false, message: 'Sign in first to add friends.' };
    }
    const mySnap: FriendSnapshot = {
      uid: meta.uid,
      driverName: careerRef.current.driverName,
      driverCode: careerRef.current.driverCode,
      driverNumber: careerRef.current.driverNumber,
      friendCode: meta.friendCode,
      teamId: careerRef.current.teamId,
    };
    return sendFriendRequest(mySnap, target);
  };

  const handleAcceptFriendRequest = async (pairId: string) => {
    await acceptFriendRequest(pairId);
  };

  const handleRemoveFriendship = async (pairId: string) => {
    await removeFriendship(pairId);
  };

  const handleExitRace = () => {
    setPaddockTab(currentHubTab);
    setActiveRace(null);
    if (accountMetaRef.current) {
      void updateDriverPresence(accountMetaRef.current.uid, 'in_paddock', true);
    }
  };

  const handleReturnToMultiplayerRoom = () => {
    setPaddockTab('multiplayer');
    setActiveRace(null);
    if (accountMetaRef.current) {
      void updateDriverPresence(accountMetaRef.current.uid, 'in_paddock', true);
    }
  };

  const handleSignOut = async () => {
    if (assistsDebounceRef.current !== null) {
      window.clearTimeout(assistsDebounceRef.current);
      assistsDebounceRef.current = null;
    }
    if (careerDebounceRef.current !== null) {
      window.clearTimeout(careerDebounceRef.current);
      careerDebounceRef.current = null;
    }
    const uid = accountMetaRef.current?.uid;
    if (uid) {
      await updateDriverPresence(uid, 'idle', true);
    }
    multiplayerClient.disconnect();
    setPendingInvites([]);
    setFriendships([]);
    setFriendProfiles({});
    setPaddockTab(undefined);
    setActiveRace(null);
    setLastCareerPayout(null);
    await signOut(auth);
  };

  const handleDeleteAccount = async (): Promise<void> => {
    const activeUser = firebaseUser;
    if (!activeUser) {
      throw new Error('You must be signed in to delete your driver account.');
    }

    if (assistsDebounceRef.current !== null) {
      window.clearTimeout(assistsDebounceRef.current);
      assistsDebounceRef.current = null;
    }
    if (careerDebounceRef.current !== null) {
      window.clearTimeout(careerDebounceRef.current);
      careerDebounceRef.current = null;
    }

    try {
      await deleteDriverAccountAndData(
        activeUser,
        accountMetaRef.current?.friendCode,
        () => {
          setDeletingAccount(true);
          multiplayerClient.disconnect();
          setAccountMeta(null);
          setPendingInvites([]);
          setFriendships([]);
          setFriendProfiles({});
          setActiveRace(null);
          setLastCareerPayout(null);
          setPaddockTab(undefined);
        }
      );

      clearLocalDriverData();
      try {
        sessionStorage.removeItem(GUEST_SESSION_KEY);
      } catch {
        // Ignore storage issues
      }
      setPendingQualiGrid(null);
      setCareer(createNewCareer());
      setIsGuestMode(false);
    } finally {
      setDeletingAccount(false);
    }
  };

  if (!authReady || hydratingAccount || deletingAccount) {
    return (
      <div className="w-full h-full bg-[#0B0D11] text-slate-100 flex items-center justify-center p-6">
        <div className="bg-[#131720] border border-white/10 rounded-xl px-8 py-6 text-center space-y-2 shadow-2xl">
          <div className="font-display text-xl font-bold tracking-wider uppercase text-white">
            Apex Grid GP
          </div>
          <div className="text-sm text-slate-400">
            {deletingAccount
              ? 'Deleting your driver account and cloud data...'
              : authReady
                ? 'Syncing your driver profile and career...'
                : 'Connecting to paddock...'}
          </div>
        </div>
      </div>
    );
  }

  if (!firebaseUser && !isGuestMode) {
    return (
      <>
        <LoginScreen
          onPreferredNameOnSignup={(name) => {
            pendingSignupNameRef.current = name;
          }}
          onPlayAsGuest={handleEnterGuestMode}
        />
        <GamepadUINavigator
          mapping={assists.gamepadMapping}
          deadzone={assists.gamepadDeadzone}
          muted={assists.muted}
        />
      </>
    );
  }

  if (firebaseUser && (hydrationError || !accountMeta)) {
    return (
      <div className="w-full h-full bg-[#0B0D11] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#131720] border border-white/10 rounded-xl p-6 space-y-4 shadow-2xl">
          <h1 className="font-display text-lg font-bold text-white">
            Cloud Profile Sync Unavailable
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed break-words">
            {hydrationError || 'Could not load your account record from Firestore.'}
          </p>
          <div className="flex items-center gap-3">
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold bg-[#E10600] hover:bg-[#c50500] text-white rounded-md cursor-pointer"
            >
              Retry
            </button>
            <button
              onClick={() => void handleSignOut()}
              className="px-4 py-2 text-xs font-medium bg-[#1B202C] hover:bg-[#232938] border border-white/15 text-slate-200 rounded-md cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleLaunchConfiguredRace = (cfg: RaceLaunchConfig) => {
    const withRival: RaceLaunchConfig =
      cfg.mode === 'career_race' && !cfg.rivalDriverCode
        ? { ...cfg, rivalDriverCode: careerRef.current.rival?.driverCode ?? null }
        : cfg;
    const finalCfg: RaceLaunchConfig = {
      ...withRival,
      teamAdminConfig: undefined,
    };
    setLastCareerPayout(null);
    setRaceSessionKey((k) => k + 1);
    setActiveRace(finalCfg);
    if (accountMetaRef.current) {
      void updateDriverPresence(accountMetaRef.current.uid, 'in_race', true);
    }
  };

  if (activeRace) {
    const upgrades = getUpgradeMultipliers(career, activeRace.mode === 'career_race');
    return (
      <>
        <RaceHUD
          key={raceSessionKey}
          config={activeRace}
          upgrades={upgrades}
          assists={assists}
          localUid={accountMeta?.uid}
          unlockedAchievements={career.achievements}
          onUnlockAchievements={handleUnlockAchievements}
          onUpdateAssists={handleUpdateAssists}
          onRaceFinished={handleRaceFinished}
          onProceedFromQualifying={(gridPosition) => {
            const targetMode = activeRace.weekendTarget ?? 'quick_race';
            const gpLaps = activeRace.weekendLaps ?? CIRCUITS[activeRace.circuitId].defaultLaps;
            handleLaunchConfiguredRace({
              mode: targetMode,
              circuitId: activeRace.circuitId,
              teamId: targetMode === 'career_race' ? careerRef.current.teamId : activeRace.teamId,
              laps: gpLaps,
              weatherPreset: activeRace.weatherPreset,
              startingCompound: activeRace.startingCompound,
              gridStartPosition: Math.max(1, Math.min(10, gridPosition)),
              driverName: activeRace.driverName,
              driverCode: activeRace.driverCode,
              driverNumber: activeRace.driverNumber,
              rivalDriverCode:
                targetMode === 'career_race' ? careerRef.current.rival?.driverCode ?? null : null,
            });
          }}
          onRestartRace={() => setRaceSessionKey((k) => k + 1)}
          onExitToPaddock={handleExitRace}
          onReturnToMultiplayerRoom={handleReturnToMultiplayerRoom}
        />
        <GamepadUINavigator
          mapping={assists.gamepadMapping}
          deadzone={assists.gamepadDeadzone}
          muted={assists.muted}
        />
      </>
    );
  }

  return (
    <div className="relative w-full h-full">
      <PaddockHub
        career={career}
        assists={assists}
        accountMeta={accountMeta}
        isGuest={!firebaseUser && isGuestMode}
        cloudSyncStatus={cloudSyncStatus}
        initialTab={paddockTab}
        pendingQualiGrid={pendingQualiGrid}
        pendingInvites={pendingInvites}
        friendships={friendships}
        friendProfiles={friendProfiles}
        onActiveTabChange={setCurrentHubTab}
        onRequestSignIn={handleExitGuestToLogin}
        onAcceptInvite={handleAcceptInvite}
        onDeclineInvite={handleDeclineInvite}
        onSendFriendRequest={handleSendFriendRequest}
        onAcceptFriendRequest={handleAcceptFriendRequest}
        onRemoveFriendship={handleRemoveFriendship}
        onUpdateAssists={handleUpdateAssists}
        onUpdateCareer={handleUpdateCareer}
        onResetCareer={handleResetCareer}
        onSignOut={() => void handleSignOut()}
        onDeleteAccount={handleDeleteAccount}
        onSyncNow={() => {
          if (careerDebounceRef.current !== null) {
            window.clearTimeout(careerDebounceRef.current);
            careerDebounceRef.current = null;
          }
          void persistCloudSnapshot(career, assists, 'in_paddock');
        }}
        onLaunchRace={handleLaunchConfiguredRace}
      />

      {lastCareerPayout && (
        <div className="fixed bottom-6 right-6 z-40 max-w-md bg-[#131720]/95 backdrop-blur-md border border-emerald-500/40 rounded-lg px-4 py-3 shadow-2xl flex items-start gap-4 text-xs">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#D4AF37] text-[#090B10] tabular-nums">
                {lastCareerPayout.performance.grade} · {lastCareerPayout.performance.score}
              </span>
              <span className="font-display font-bold text-white">
                {lastCareerPayout.seasonCompleted ? 'Season Finale · ' : 'Race Review · '}
                +{lastCareerPayout.pointsEarned} PTS
                {lastCareerPayout.fastestLapBonus ? ' (FL)' : ''} · +
                {lastCareerPayout.creditsEarned.toLocaleString()} CR
              </span>
            </div>
            <div className="text-slate-300 font-mono text-[11px] tabular-nums">
              {lastCareerPayout.performance.cleanRace ? 'Clean' : `${lastCareerPayout.performance.penaltiesSec}s pen`}
              {' · '}
              {lastCareerPayout.performance.beatTeammate
                ? `Beat ${lastCareerPayout.performance.teammateCode ?? 'mate'}`
                : 'Behind mate'}
              {lastCareerPayout.performance.overtakes > 0
                ? ` · ${lastCareerPayout.performance.overtakes} ovt`
                : ''}
              {lastCareerPayout.performance.positionsGained > 0
                ? ` · +${lastCareerPayout.performance.positionsGained} pos`
                : ''}
              {lastCareerPayout.targetMet ? ' · Target met' : ''}
            </div>
            {lastCareerPayout.unlockedOffers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span className="text-[#D4AF37] font-semibold">
                  Promotion unlocked: {lastCareerPayout.unlockedOffers.map((o) => o.teamName).join(', ')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPaddockTab('career');
                    setLastCareerPayout(null);
                  }}
                  className="underline text-white hover:text-[#D4AF37] cursor-pointer"
                >
                  View Offer
                </button>
              </div>
            )}
          </div>
          <button
            onClick={() => setLastCareerPayout(null)}
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      {recordNotice && (
        <div className="fixed bottom-6 left-6 z-40 max-w-sm bg-[#131720]/95 backdrop-blur-md border border-[#D4AF37]/50 rounded-lg px-4 py-3 shadow-2xl flex items-start gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="font-display font-bold text-[#D4AF37]">{recordNotice.title}</div>
            <div className="text-slate-300 leading-relaxed">{recordNotice.detail}</div>
          </div>
          <button
            type="button"
            onClick={() => setRecordNotice(null)}
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* CC BY 4.0 attribution for the car model */}
      <div className="fixed bottom-1 right-2 z-30 text-[10px] text-slate-400/70">
        Car model: <a href="https://skfb.ly/oSVBL" target="_blank" rel="noreferrer" className="underline">“Aston Martin F1 AMR23 2023”</a> by Redgrund,{' '}
        <a href="http://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" className="underline">CC BY 4.0</a> (modified)
      </div>
      <GamepadUINavigator
        mapping={assists.gamepadMapping}
        deadzone={assists.gamepadDeadzone}
        muted={assists.muted}
      />
    </div>
  );
}
