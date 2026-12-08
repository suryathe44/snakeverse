import React, { useEffect, useState } from 'react';
import {
  ACHIEVEMENTS,
  FOOD_SKINS,
  MAP_LIST,
  MISSIONS,
  SNAKE_SKINS,
  SNAKE_TRAILS,
  getRankTierInfo,
  type GlobalLeaderboardRow,
  type GlobalTournament,
  type MapId,
  type MatchReplayMeta,
  type PlayerProfile,
} from '@snakeverse/shared';
import { soundEngine } from '../audio/soundEngine';

interface CollectionViewProps {
  profile: PlayerProfile;
  onUpdateProfile: (payload: Record<string, unknown>) => Promise<void>;
}

export const CollectionView: React.FC<CollectionViewProps> = ({ profile, onUpdateProfile }) => {
  const [tab, setTab] = useState<'skins' | 'trails' | 'food' | 'maps'>('skins');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="font-display" style={{ margin: 0, fontSize: 24, color: '#00f5d4' }}>SNAKE COLLECTION</h2>
          <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: 13 }}>
            Cosmetic upgrades unlocked with Coins & XP. Zero pay-to-win advantages.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {(['skins', 'trails', 'food', 'maps'] as const).map((t) => (
            <button
              key={t}
              className={tab === t ? 'btn-primary' : 'btn-secondary'}
              style={{ padding: '8px 16px', fontSize: 12 }}
              onClick={() => {
                soundEngine.playUiClick();
                setTab(t);
              }}
            >
              {t.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {tab === 'skins' && (
        <>
          <div className="neon-card" style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
            <div>
              <div className="font-display" style={{ fontSize: 14, color: '#f72585' }}>CUSTOM CHROMA PALETTE</div>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>Used when "Custom Chroma" skin is equipped.</div>
            </div>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                Primary
                <input
                  type="color"
                  value={profile.customPrimaryColor}
                  onChange={(e) => onUpdateProfile({ customPrimaryColor: e.target.value })}
                  style={{ width: 42, height: 32, padding: 2 }}
                />
              </label>
              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                Secondary
                <input
                  type="color"
                  value={profile.customSecondaryColor}
                  onChange={(e) => onUpdateProfile({ customSecondaryColor: e.target.value })}
                  style={{ width: 42, height: 32, padding: 2 }}
                />
              </label>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 14 }}>
            {SNAKE_SKINS.map((skin) => {
              const unlocked = profile.unlockedSkins.includes(skin.id);
              const equipped = profile.selectedSkin === skin.id;
              return (
                <div key={skin.id} className="neon-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: '50%',
                        background: `linear-gradient(135deg, ${skin.primaryColor}, ${skin.secondaryColor})`,
                        boxShadow: `0 0 16px ${skin.glowColor}`,
                      }}
                    />
                    <div>
                      <div className="font-display" style={{ fontSize: 14, fontWeight: 700 }}>{skin.name}</div>
                      <div style={{ fontSize: 11, color: '#94a3b8' }}>Lv.{skin.unlockLevel} • {skin.pattern}</div>
                    </div>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: '#cbd5e1', flex: 1 }}>{skin.description}</p>
                  {equipped ? (
                    <button className="btn-secondary" disabled style={{ opacity: 0.7, borderColor: '#00f5d4', color: '#00f5d4' }}>
                      EQUIPPED
                    </button>
                  ) : unlocked ? (
                    <button
                      className="btn-primary"
                      style={{ padding: '8px 14px', fontSize: 12 }}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onUpdateProfile({ selectedSkin: skin.id });
                      }}
                    >
                      EQUIP
                    </button>
                  ) : (
                    <button
                      className="btn-pink"
                      style={{ padding: '8px 14px', fontSize: 12, opacity: profile.coins >= skin.cost && profile.level >= skin.unlockLevel ? 1 : 0.45 }}
                      disabled={profile.coins < skin.cost || profile.level < skin.unlockLevel}
                      onClick={() => {
                        soundEngine.playPowerUp();
                        onUpdateProfile({ unlockItem: { kind: 'skin', id: skin.id }, selectedSkin: skin.id });
                      }}
                    >
                      UNLOCK ({skin.cost} 🪙)
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {tab === 'trails' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 14 }}>
          {SNAKE_TRAILS.map((trail) => {
            const unlocked = profile.unlockedTrails.includes(trail.id);
            const equipped = profile.selectedTrail === trail.id;
            return (
              <div key={trail.id} className="neon-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: trail.color, boxShadow: `0 0 12px ${trail.color}` }} />
                  <div>
                    <div className="font-display" style={{ fontSize: 14 }}>{trail.name}</div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>Lv.{trail.unlockLevel}</div>
                  </div>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: '#cbd5e1', flex: 1 }}>{trail.description}</p>
                {equipped ? (
                  <button className="btn-secondary" disabled style={{ color: '#00f5d4', borderColor: '#00f5d4' }}>EQUIPPED</button>
                ) : unlocked ? (
                  <button className="btn-primary" style={{ padding: '8px 14px', fontSize: 12 }} onClick={() => onUpdateProfile({ selectedTrail: trail.id })}>
                    EQUIP
                  </button>
                ) : (
                  <button
                    className="btn-pink"
                    style={{ padding: '8px 14px', fontSize: 12 }}
                    disabled={profile.coins < trail.cost || profile.level < trail.unlockLevel}
                    onClick={() => onUpdateProfile({ unlockItem: { kind: 'trail', id: trail.id }, selectedTrail: trail.id })}
                  >
                    UNLOCK ({trail.cost} 🪙)
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'food' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 14 }}>
          {FOOD_SKINS.map((food) => {
            const unlocked = profile.unlockedFoodSkins.includes(food.id);
            const equipped = profile.selectedFoodSkin === food.id;
            return (
              <div key={food.id} className="neon-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ width: 26, height: 26, borderRadius: '50%', background: food.primaryColor, boxShadow: `0 0 12px ${food.glowColor}` }} />
                  <div>
                    <div className="font-display" style={{ fontSize: 14 }}>{food.name}</div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>Shape: {food.shape}</div>
                  </div>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: '#cbd5e1', flex: 1 }}>{food.description}</p>
                {equipped ? (
                  <button className="btn-secondary" disabled style={{ color: '#00f5d4', borderColor: '#00f5d4' }}>EQUIPPED</button>
                ) : unlocked ? (
                  <button className="btn-primary" style={{ padding: '8px 14px', fontSize: 12 }} onClick={() => onUpdateProfile({ selectedFoodSkin: food.id })}>
                    EQUIP
                  </button>
                ) : (
                  <button
                    className="btn-pink"
                    style={{ padding: '8px 14px', fontSize: 12 }}
                    disabled={profile.coins < food.cost || profile.level < food.unlockLevel}
                    onClick={() => onUpdateProfile({ unlockItem: { kind: 'food', id: food.id }, selectedFoodSkin: food.id })}
                  >
                    UNLOCK ({food.cost} 🪙)
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'maps' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 14 }}>
          {MAP_LIST.map((m) => (
            <div key={m.id} className="neon-card" style={{ padding: 16, borderColor: m.borderColor }}>
              <div
                style={{
                  height: 54,
                  borderRadius: 10,
                  marginBottom: 10,
                  background: `linear-gradient(135deg, ${m.bgPrimary}, ${m.bgSecondary})`,
                  border: `2px solid ${m.borderColor}`,
                  boxShadow: `inset 0 0 16px ${m.borderGlow}`,
                }}
              />
              <div className="font-display" style={{ fontSize: 14, color: m.accentColor }}>{m.name}</div>
              <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 4 }}>{m.subtitle}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface LeaderboardViewProps {
  profile: PlayerProfile;
  globalRows: GlobalLeaderboardRow[];
  friendsRows: GlobalLeaderboardRow[];
  modeFilter: string;
  onChangeModeFilter: (m: string) => void;
  onAddFriend: (friendId: string) => Promise<void>;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  profile,
  globalRows,
  friendsRows,
  modeFilter,
  onChangeModeFilter,
  onAddFriend,
}) => {
  const [tab, setTab] = useState<'global' | 'friends'>('global');
  const [friendCode, setFriendCode] = useState('');
  const rows = tab === 'global' ? globalRows : friendsRows;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <h2 className="font-display" style={{ margin: 0, fontSize: 24, color: '#fee440' }}>HALL OF SERPENTS</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className={tab === 'global' ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab('global')}>
            GLOBAL
          </button>
          <button className={tab === 'friends' ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab('friends')}>
            FRIENDS
          </button>
        </div>
      </div>

      {tab === 'global' ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['all', 'ranked', 'tournament', 'classic', 'arena', 'battle_royale', 'team', 'infinite', 'challenge'].map((m) => (
            <button
              key={m}
              className={modeFilter === m ? 'btn-pink' : 'btn-secondary'}
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => onChangeModeFilter(m)}
            >
              {m.replace('_', ' ').toUpperCase()}
            </button>
          ))}
        </div>
      ) : (
        <div className="neon-card" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 12, color: '#cbd5e1' }}>
            Your Friend ID: <strong style={{ color: '#00f5d4' }}>{profile.playerId}</strong>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              placeholder="Enter Friend Player ID..."
              value={friendCode}
              onChange={(e) => setFriendCode(e.target.value)}
            />
            <button
              className="btn-primary"
              style={{ padding: '8px 14px', fontSize: 12 }}
              onClick={() => {
                if (friendCode.trim()) {
                  onAddFriend(friendCode.trim());
                  setFriendCode('');
                }
              }}
            >
              ADD FRIEND
            </button>
          </div>
        </div>
      )}

      <div className="glass-panel" style={{ borderRadius: 16, overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'rgba(255,255,255,0.05)', color: '#94a3b8' }}>
              <th style={{ padding: 12 }}>RANK</th>
              <th style={{ padding: 12 }}>PLAYER</th>
              <th style={{ padding: 12 }}>ELO</th>
              <th style={{ padding: 12 }}>MODE</th>
              <th style={{ padding: 12 }}>MAP</th>
              <th style={{ padding: 12 }}>KILLS</th>
              <th style={{ padding: 12 }}>SCORE</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: '#94a3b8' }}>
                  No recorded scores yet. Complete a match to claim #1!
                </td>
              </tr>
            ) : (
              rows.map((r, i) => {
                const rankInfo = getRankTierInfo(r.elo ?? 1000);
                return (
                  <tr key={`${r.playerId}-${r.achievedAt}-${i}`} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                    <td className="font-display" style={{ padding: 12, color: i < 3 ? '#fee440' : '#cbd5e1' }}>#{i + 1}</td>
                    <td style={{ padding: 12, fontWeight: 600 }}>
                      {r.username} <span style={{ color: '#94a3b8', fontSize: 11 }}>Lv.{r.level}</span>
                    </td>
                    <td style={{ padding: 12, fontSize: 12, color: rankInfo.color }}>
                      {rankInfo.badge} {r.elo ?? 1000}
                    </td>
                    <td style={{ padding: 12, textTransform: 'uppercase', fontSize: 11, color: '#00f5d4' }}>{r.mode}</td>
                    <td style={{ padding: 12, fontSize: 12, color: '#cbd5e1' }}>{r.mapId}</td>
                    <td style={{ padding: 12 }}>{r.kills}</td>
                    <td className="font-display" style={{ padding: 12, color: '#4ade80', fontWeight: 700 }}>{r.score}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

interface ProfileViewProps {
  profile: PlayerProfile;
  replays: MatchReplayMeta[];
  onUpdateUsername: (name: string) => Promise<void>;
  onWatchReplay: (replayId: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ profile, replays, onUpdateUsername, onWatchReplay }) => {
  const [nameInput, setNameInput] = useState(profile.username);
  useEffect(() => {
    setNameInput(profile.username);
  }, [profile.username]);
  const xpPct = Math.min(100, Math.round((profile.xp / Math.max(1, profile.xpToNext)) * 100));
  const rankInfo = getRankTierInfo(profile.elo ?? 1000);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="neon-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>PLAYER ID: {profile.playerId}</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={18} />
            <button className="btn-primary" style={{ padding: '9px 14px', fontSize: 12 }} onClick={() => onUpdateUsername(nameInput)}>
              SAVE NAME
            </button>
          </div>
        </div>
        <div className="neon-card" style={{ padding: '10px 16px', borderColor: rankInfo.color }}>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>COMPETITIVE RANK</div>
          <div className="font-display" style={{ fontSize: 18, color: rankInfo.color, fontWeight: 800 }}>
            {rankInfo.badge} {rankInfo.tier} • {profile.elo ?? 1000} ELO
          </div>
          <div style={{ fontSize: 11, color: '#cbd5e1' }}>
            Ranked Wins: {profile.rankedWins ?? 0} / {profile.rankedMatches ?? 0}
          </div>
        </div>
        <div style={{ minWidth: 220, flex: 1, maxWidth: 320 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
            <span className="font-display" style={{ color: '#00f5d4' }}>LEVEL {profile.level}</span>
            <span>{profile.xp} / {profile.xpToNext} XP</span>
          </div>
          <div style={{ height: 10, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
            <div style={{ width: `${xpPct}%`, height: '100%', background: 'linear-gradient(90deg, #00f5d4, #f72585)' }} />
          </div>
        </div>
      </div>

      {/* Career Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {[
          ['GAMES PLAYED', profile.stats.gamesPlayed],
          ['VICTORIES', profile.stats.wins],
          ['TOTAL KILLS', profile.stats.totalKills],
          ['BEST CLASSIC', profile.stats.bestClassicScore],
          ['BEST ARENA', profile.stats.bestArenaScore],
          ['BEST INFINITE', profile.stats.bestInfiniteScore],
        ].map(([label, val]) => (
          <div key={String(label)} className="neon-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>{label}</div>
            <div className="font-display" style={{ fontSize: 22, color: '#00f5d4', marginTop: 4 }}>{val}</div>
          </div>
        ))}
      </div>

      {/* Missions & Achievements */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div className="glass-panel" style={{ padding: 18, borderRadius: 16 }}>
          <h3 className="font-display" style={{ marginTop: 0, fontSize: 16, color: '#fee440' }}>ACHIEVEMENTS</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {ACHIEVEMENTS.map((a) => {
              const done = profile.achievements.includes(a.id);
              return (
                <div
                  key={a.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: 10,
                    borderRadius: 10,
                    background: done ? 'rgba(0, 245, 212, 0.1)' : 'rgba(255,255,255,0.03)',
                    border: `1px solid ${done ? 'rgba(0,245,212,0.4)' : 'rgba(255,255,255,0.07)'}`,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{a.icon} {a.title}</div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>{a.description}</div>
                  </div>
                  <div style={{ fontSize: 11, color: done ? '#4ade80' : '#fee440', fontWeight: 700 }}>
                    {done ? 'UNLOCKED' : `+${a.coinReward} 🪙`}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="glass-panel" style={{ padding: 18, borderRadius: 16 }}>
          <h3 className="font-display" style={{ marginTop: 0, fontSize: 16, color: '#00bbf9' }}>MISSIONS & HISTORY</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            {MISSIONS.map((m) => {
              const curr = Number(profile.stats[m.metric] || 0);
              const done = profile.completedMissions.includes(m.id);
              return (
                <div key={m.id} style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <strong>{m.title}</strong>
                    <span style={{ color: done ? '#4ade80' : '#00f5d4' }}>
                      {done ? 'COMPLETED' : `${Math.min(curr, m.target)}/${m.target}`}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>{m.description}</div>
                </div>
              );
            })}
          </div>

          <div className="font-display" style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>RECENT MATCHES</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
            {profile.matchHistory.slice(0, 5).map((h) => (
              <div key={h.matchId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, padding: '6px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: 8, gap: 8 }}>
                <span>{h.mode.toUpperCase()} • {h.mapId}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: '#00f5d4' }}>{h.score} pts (+{h.xpEarned} XP)</span>
                  {h.replayId && (
                    <button className="btn-secondary" style={{ padding: '3px 8px', fontSize: 10 }} onClick={() => onWatchReplay(h.replayId!)}>
                      Replay
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="font-display" style={{ fontSize: 12, color: '#f72585', marginBottom: 8 }}>RECORDED MATCH REPLAYS</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {replays.length === 0 ? (
              <div style={{ fontSize: 12, color: '#94a3b8' }}>Play a multiplayer match to record a replay!</div>
            ) : (
              replays.slice(0, 6).map((rep) => (
                <div key={rep.replayId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, padding: '7px 10px', background: 'rgba(255,255,255,0.04)', borderRadius: 8, gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>{rep.mode.toUpperCase()} • {rep.mapId}</div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>
                      {rep.durationSec}s • {rep.playerNames.slice(0, 3).join(', ')}
                    </div>
                  </div>
                  <button className="btn-pink" style={{ padding: '5px 10px', fontSize: 11 }} onClick={() => onWatchReplay(rep.replayId)}>
                    WATCH
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface TournamentsViewProps {
  profile: PlayerProfile;
  tournaments: GlobalTournament[];
  onRegister: (tournamentId: string) => Promise<void>;
  onPlayTournament: (tournamentId: string) => void;
}

export const TournamentsView: React.FC<TournamentsViewProps> = ({
  profile,
  tournaments,
  onRegister,
  onPlayTournament,
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
    <div>
      <h2 className="font-display" style={{ margin: 0, fontSize: 24, color: '#c084fc' }}>GLOBAL TOURNAMENTS</h2>
      <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: 13 }}>
        Server-validated competitive tournaments. Register and compete for top standings and prize pools!
      </p>
    </div>

    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))', gap: 16 }}>
      {tournaments.map((t) => {
        const registered = t.entries.some((e) => e.playerId === profile.playerId);
        return (
          <div key={t.id} className="glass-panel" style={{ padding: 20, borderRadius: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span
                style={{
                  fontSize: 10,
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: t.status === 'active' ? 'rgba(74,222,128,0.16)' : 'rgba(250,204,21,0.16)',
                  color: t.status === 'active' ? '#4ade80' : '#facc15',
                  fontWeight: 800,
                }}
              >
                {t.status.toUpperCase()}
              </span>
              <span style={{ fontSize: 12, color: '#fee440', fontWeight: 700 }}>
                Prize: {t.prizeCoins} 🪙 + {t.prizeXp} XP
              </span>
            </div>

            <div>
              <h3 className="font-display" style={{ margin: '4px 0', fontSize: 17 }}>{t.title}</h3>
              <p style={{ margin: 0, fontSize: 12, color: '#cbd5e1' }}>{t.description}</p>
            </div>

            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              Mode: <strong style={{ color: '#00f5d4' }}>{t.mode.toUpperCase()}</strong> • Map: {t.mapId} • Entrants: {t.entries.length}/{t.maxPlayers}
            </div>

            {t.entries.length > 0 && (
              <div className="neon-card" style={{ padding: 10 }}>
                <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 6 }}>TOP STANDINGS</div>
                {t.entries.slice(0, 4).map((e, idx) => (
                  <div key={e.playerId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0' }}>
                    <span>#{idx + 1} {e.username}</span>
                    <strong style={{ color: '#00f5d4' }}>{e.points} pts</strong>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: 'auto' }}>
              {!registered && t.status !== 'completed' && (
                <button className="btn-secondary" style={{ flex: 1 }} onClick={() => onRegister(t.id)}>
                  REGISTER
                </button>
              )}
              {t.status === 'active' && (
                <button className="btn-primary" style={{ flex: 1 }} onClick={() => onPlayTournament(t.id)}>
                  PLAY MATCH
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  </div>
);

export const MapSelectorGrid: React.FC<{ selected: MapId; onSelect: (id: MapId) => void }> = ({ selected, onSelect }) => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
    {MAP_LIST.map((m) => {
      const active = selected === m.id;
      return (
        <button
          key={m.id}
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onSelect(m.id);
          }}
          style={{
            textAlign: 'left',
            cursor: 'pointer',
            padding: 10,
            borderRadius: 12,
            background: active ? 'rgba(0, 245, 212, 0.12)' : 'rgba(255, 255, 255, 0.04)',
            border: `2px solid ${active ? m.borderColor : 'rgba(255,255,255,0.1)'}`,
            color: '#f8fafc',
          }}
        >
          <div
            style={{
              height: 22,
              borderRadius: 6,
              marginBottom: 6,
              background: `linear-gradient(135deg, ${m.bgPrimary}, ${m.bgSecondary})`,
              border: `1px solid ${m.borderColor}`,
            }}
          />
          <div className="font-display" style={{ fontSize: 11, fontWeight: 700, color: active ? m.accentColor : '#f8fafc' }}>
            {m.name}
          </div>
        </button>
      );
    })}
  </div>
);
