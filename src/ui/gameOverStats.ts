import type { GameOverReason, GearId, LeaderboardEntry, NeighborhoodId } from '../../shared/types';

export interface GameOverSummary {
  reason: GameOverReason;
  playerName: string;
  neighborhood: NeighborhoodId;
  gearId: GearId;
  score: number;
  personalBest: number;
  isNewPersonalBest: boolean;
  runDurationSec: number;
  venuesVisited: number;
  errandsDone: number;
  listsCleared: number;
  feedsCompleted: number;
  burpsLanded: number;
  diapersChanged: number;
  napsAchieved: number;
  playdatesHad: number;
  distanceMeters: number;
  peakCombo: number;
  leaderboard: LeaderboardEntry[];
  leaderboardSynced: boolean;
}

export type StandingRow =
  | { kind: 'entry'; rank: number; entry: LeaderboardEntry; isSelf: boolean }
  | { kind: 'ellipsis' };

export interface RelativeStanding {
  rank: number;
  totalPlayers: number;
  othersCount: number;
  beatenCount: number;
  topPercent: number;
  leaderScore: number;
  leaderName: string;
  nextAhead: {
    rank: number;
    name: string;
    score: number;
    pointsNeeded: number;
  } | null;
  averageOtherScore: number | null;
  selfPctOfLeader: number;
  avgPctOfLeader: number | null;
  visibleRows: StandingRow[];
}

export function computeRelativeStanding(summary: GameOverSummary): RelativeStanding {
  const selfLower = summary.playerName.trim().toLowerCase();
  const deduped = new Map<string, { entry: LeaderboardEntry; isSelf: boolean }>();

  for (const raw of summary.leaderboard) {
    const key = raw.name.trim().toLowerCase();
    if (!key) continue;
    const isSelf = key === selfLower;
    const prev = deduped.get(key);
    if (!prev || raw.score > prev.entry.score) {
      deduped.set(key, { entry: { ...raw }, isSelf });
    }
  }

  const selfScore = Math.max(0, Math.round(summary.personalBest));
  const existingSelf = deduped.get(selfLower);
  if (existingSelf) {
    if (selfScore >= existingSelf.entry.score) {
      existingSelf.entry = {
        ...existingSelf.entry,
        score: selfScore,
        gearId: summary.gearId,
        neighborhood: summary.neighborhood,
        venuesVisited: Math.max(existingSelf.entry.venuesVisited, summary.venuesVisited),
        burpsLanded: Math.max(existingSelf.entry.burpsLanded, summary.burpsLanded),
        errandsDone: Math.max(existingSelf.entry.errandsDone ?? 0, summary.errandsDone),
        updatedAt: Date.now(),
      };
    }
    existingSelf.isSelf = true;
  } else {
    deduped.set(selfLower, {
      entry: {
        name: summary.playerName,
        score: selfScore,
        gearId: summary.gearId,
        neighborhood: summary.neighborhood,
        venuesVisited: summary.venuesVisited,
        burpsLanded: summary.burpsLanded,
        errandsDone: summary.errandsDone,
        updatedAt: Date.now(),
      },
      isSelf: true,
    });
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => {
    if (b.entry.score !== a.entry.score) return b.entry.score - a.entry.score;
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return b.entry.updatedAt - a.entry.updatedAt;
  });

  const selfIndex = Math.max(0, sorted.findIndex((item) => item.isSelf));
  const rank = selfIndex + 1;
  const totalPlayers = sorted.length;
  const others = sorted.filter((_, idx) => idx !== selfIndex);
  const othersCount = others.length;
  const beatenCount = Math.max(0, totalPlayers - rank);
  const topPercent = totalPlayers > 0 ? Math.max(1, Math.round((rank / totalPlayers) * 100)) : 100;

  const leader = sorted[0]?.entry;
  const leaderScore = leader?.score ?? 0;
  const leaderName = leader?.name ?? summary.playerName;

  const nextAhead =
    selfIndex > 0
      ? {
          rank: selfIndex,
          name: sorted[selfIndex - 1].entry.name,
          score: sorted[selfIndex - 1].entry.score,
          pointsNeeded: Math.max(1, sorted[selfIndex - 1].entry.score - selfScore + 1),
        }
      : null;

  const averageOtherScore =
    othersCount > 0
      ? Math.round(others.reduce((acc, item) => acc + item.entry.score, 0) / othersCount)
      : null;

  const selfPctOfLeader =
    leaderScore > 0 ? Math.min(100, Math.round((selfScore / leaderScore) * 100)) : 0;
  const avgPctOfLeader =
    leaderScore > 0 && averageOtherScore !== null
      ? Math.min(100, Math.round((averageOtherScore / leaderScore) * 100))
      : null;

  const visibleRows: StandingRow[] = [];
  if (selfIndex < 6) {
    const count = Math.min(sorted.length, 6);
    for (let i = 0; i < count; i++) {
      visibleRows.push({
        kind: 'entry',
        rank: i + 1,
        entry: sorted[i].entry,
        isSelf: sorted[i].isSelf,
      });
    }
  } else {
    visibleRows.push({
      kind: 'entry',
      rank: 1,
      entry: sorted[0].entry,
      isSelf: sorted[0].isSelf,
    });
    visibleRows.push({ kind: 'ellipsis' });
    const start = Math.max(1, selfIndex - 1);
    const end = Math.min(sorted.length - 1, selfIndex + 1);
    for (let i = start; i <= end; i++) {
      visibleRows.push({
        kind: 'entry',
        rank: i + 1,
        entry: sorted[i].entry,
        isSelf: sorted[i].isSelf,
      });
    }
  }

  return {
    rank,
    totalPlayers,
    othersCount,
    beatenCount,
    topPercent,
    leaderScore,
    leaderName,
    nextAhead,
    averageOtherScore,
    selfPctOfLeader,
    avgPctOfLeader,
    visibleRows,
  };
}
