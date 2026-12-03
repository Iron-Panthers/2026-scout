import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Loader2 } from "lucide-react";
import { TeamLogo } from "@/components/TeamLogo";
import { getEventRankings, type TBATeamRanking, type TBATeamSimple } from "@/lib/blueAlliance";
import { isDevEventId } from "@/lib/devMode";
import { eventTeamScoreAverages, getDefenseElos, loadEventData, type TeamScoreAverages } from "@/lib/strategyData";
import { cn } from "@/lib/utils";
import type { Event } from "@/types";

/** A column the table can be sorted by. */
type SortKey = "rank" | "number" | "total" | "auto" | "teleop" | "endgame" | "record" | "rp" | "elo";

/** Everything a row shows (null: not known yet, or not reported). */
interface TeamStats {
  team: TBATeamSimple;
  ranking: TBATeamRanking | null;
  scores: TeamScoreAverages | null;
  /** DC (defensive capability) ELO; null until a qualitative scout has ranked the team. */
  elo: number | null;
}

/** Share of qualification matches won (ties count as half), for sorting by record. */
function winShare(record: TBATeamRanking["record"]): number | null {
  if (!record) return null;
  const played = record.wins + record.losses + record.ties;
  return played > 0 ? (record.wins + record.ties / 2) / played : null;
}

const SORT_VALUE: Record<SortKey, (stats: TeamStats) => number | null> = {
  rank: (s) => s.ranking?.rank ?? null,
  number: (s) => s.team.team_number,
  total: (s) => s.scores?.total ?? null,
  auto: (s) => s.scores?.auto ?? null,
  teleop: (s) => s.scores?.teleop ?? null,
  endgame: (s) => s.scores?.endgame ?? null,
  record: (s) => winShare(s.ranking?.record ?? null),
  rp: (s) => s.ranking?.rpAverage ?? null,
  elo: (s) => s.elo,
};

/** Columns, with the direction each sorts in first (rank and number lowest first, the rest highest). */
const COLUMNS: Array<{ key: SortKey | null; label: string; title?: string; ascending?: boolean; className?: string }> = [
  { key: "rank", label: "Rank", title: "TBA qualification rank", ascending: true, className: "w-16 text-left" },
  { key: "number", label: "Team", ascending: true, className: "text-left" },
  { key: null, label: "Name", className: "text-left" },
  { key: "total", label: "Avg pts", title: "Average scouted points per match" },
  { key: "auto", label: "Auto", title: "Average scouted auto points (FUEL and auto climb)" },
  { key: "teleop", label: "Teleop", title: "Average scouted teleop points (FUEL)" },
  { key: "endgame", label: "Endgame", title: "Average scouted endgame points (climb)" },
  { key: "record", label: "Record", title: "TBA qualification record (W-L-T), sorted by share of matches won" },
  { key: "rp", label: "RP", title: "TBA average ranking points per match" },
  { key: "elo", label: "ELO", title: "DC (defensive capability) ELO, from qualitative scouting" },
];

const decimal = (value: number | null | undefined, places = 1) => (value == null ? "—" : value.toFixed(places));

/**
 * Every team at the event in a table: TBA rank, record and RP average, the scouting averages
 * (total, auto, teleop, endgame points) and DC ELO. Tap a column heading to sort by it (again to
 * flip it); teams without a value always sit at the bottom. Tap a row to open the team.
 */
export function EventTeamsGrid({ teams, event, userId, userName, devMode, onSelectTeam }: {
  teams: TBATeamSimple[];
  event: Event;
  userId?: string;
  userName: string | null;
  devMode: boolean;
  onSelectTeam: (team: TBATeamSimple) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: "rank", ascending: true });
  const [loaded, setLoaded] = useState<{
    eventId: string;
    rankings: Map<number, TBATeamRanking>;
    scores: Map<number, TeamScoreAverages>;
    elos: Map<number, number>;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    // The dev sandbox's events aren't on TBA, so they have no rankings
    const sandbox = devMode && userId && isDevEventId(event.id) ? { userId, userName } : null;
    const rankings = sandbox || !event.event_code
      ? Promise.resolve(new Map<number, TBATeamRanking>())
      : getEventRankings(event.event_code).catch((cause) => {
          console.error("Could not load the event's rankings:", cause);
          return new Map<number, TBATeamRanking>();
        });
    const scouting = loadEventData(event, sandbox)
      .then((data) => ({
        scores: eventTeamScoreAverages(data.quant),
        elos: new Map([...getDefenseElos(data.qual)].map(([team, elo]) => [team, elo.rating])),
      }))
      .catch((cause) => {
        console.error("Could not load the event's scouting data:", cause);
        return { scores: new Map<number, TeamScoreAverages>(), elos: new Map<number, number>() };
      });
    Promise.all([rankings, scouting]).then(([rankingMap, { scores, elos }]) => {
      if (mounted) setLoaded({ eventId: event.id, rankings: rankingMap, scores, elos });
    });
    return () => { mounted = false; };
  }, [event, userId, userName, devMode]);

  const data = loaded?.eventId === event.id ? loaded : null;
  const rows = useMemo(() => {
    const stats: TeamStats[] = teams.map((team) => ({
      team,
      ranking: data?.rankings.get(team.team_number) ?? null,
      scores: data?.scores.get(team.team_number) ?? null,
      elo: data?.elos.get(team.team_number) ?? null,
    }));
    const value = SORT_VALUE[sort.key];
    return stats.sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (av == null || bv == null) {
        return av == null && bv == null ? a.team.team_number - b.team.team_number : av == null ? 1 : -1;
      }
      return (sort.ascending ? av - bv : bv - av) || a.team.team_number - b.team.team_number;
    });
  }, [teams, data, sort]);

  // The average-points column is colored by how a team compares with the rest, along a reverse
  // rainbow: purple for the best, through blue, green and yellow, to red for the worst
  const totals = rows.flatMap((row) => (row.scores ? [row.scores.total] : []));
  const lowest = Math.min(...totals);
  const highest = Math.max(...totals);
  const shade = (total: number) => (highest > lowest ? (total - lowest) / (highest - lowest) : 0.5);

  const pick = (key: SortKey, ascending = false) =>
    setSort((current) => (current.key === key ? { key, ascending: !current.ascending } : { key, ascending }));

  return (
    <div className="space-y-2">
      {!data ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          Loading rankings and scouting averages...
        </p>
      ) : data.rankings.size === 0 ? (
        <p className="text-xs text-muted-foreground">TBA hasn't posted rankings for this event yet, so rank, record and RP are blank.</p>
      ) : null}
      <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
        <table className="w-full min-w-[760px] border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/60">
              {COLUMNS.map((column) => {
                const active = column.key !== null && sort.key === column.key;
                return (
                  <th
                    key={column.label}
                    scope="col"
                    aria-sort={active ? (sort.ascending ? "ascending" : "descending") : undefined}
                    className={cn("px-3 py-2.5 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground", column.className)}
                  >
                    {column.key === null ? (
                      column.label
                    ) : (
                      <button
                        type="button"
                        title={column.title}
                        onClick={() => pick(column.key!, column.ascending)}
                        className={cn(
                          "inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground",
                          active && "text-primary"
                        )}
                      >
                        {column.label}
                        {active && (sort.ascending ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ team, ranking, scores, elo }) => {
              const record = ranking?.record;
              return (
                <tr
                  key={team.team_number}
                  onClick={() => onSelectTeam(team)}
                  className="cursor-pointer border-b last:border-b-0 hover:bg-accent/50"
                >
                  <td className="px-3 py-2 text-left tabular-nums text-muted-foreground">{ranking?.rank ?? "—"}</td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <TeamLogo teamNumber={team.team_number} className="h-7 w-7 shrink-0 rounded object-contain" />
                      <span className="font-mono font-bold">{team.team_number}</span>
                    </span>
                  </td>
                  <td className="max-w-[14rem] truncate px-3 py-2 text-left text-muted-foreground">{team.nickname || "Unknown team"}</td>
                  <td className="px-3 py-2 text-center">
                    {scores ? (
                      <span
                        className="inline-block min-w-[3.5rem] rounded-md px-2 py-0.5 font-mono font-semibold tabular-nums"
                        style={{ backgroundColor: `hsl(${Math.round(270 * shade(scores.total))} 85% 60% / 0.5)` }}
                      >
                        {decimal(scores.total)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums">{decimal(scores?.auto)}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{decimal(scores?.teleop)}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{decimal(scores?.endgame)}</td>
                  <td className="px-3 py-2 text-center tabular-nums">
                    {record ? `${record.wins}-${record.losses}${record.ties ? `-${record.ties}` : ""}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums">{decimal(ranking?.rpAverage, 2)}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{elo == null ? "—" : Math.round(elo)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
