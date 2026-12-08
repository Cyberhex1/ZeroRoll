import { RulesMode, XP_FOR_LEVEL, fmtMod, proficienciesOf, proficiencyBonus } from '../dnd/rules';
import { Portrait } from './ui/Portrait';
import { PortraitsOffError, setFreePortraitsAllowed } from '../lib/portraits';
import React, { useState } from 'react';
import {
  Shield,
  Heart,
  Sparkles,
  Package,
  BookOpen,
  Zap,
  Swords,
  RefreshCw,
  Camera,
  Info
} from 'lucide-react';
import { CharacterSheet, ExperienceCategory, GameWorldState } from '../types';
import { generateAvatarAI } from '../lib/geminiService';

interface CharacterSheetPanelProps {
  character: CharacterSheet;
  onUpdateCharacter: (updater: (prev: CharacterSheet) => CharacterSheet) => void;
  onRollStat: (statName: string, modifier: number) => void;
  experienceCategory?: ExperienceCategory;
  currentLocation?: string;
  recentStoryContext?: string;
  selectedModel?: string;
  /** Full 5e shows AC, initiative, XP, gold, proficiencies and death saves; Narrative dice hides them. */
  rulesMode?: RulesMode;
  /** The engine's scene state: foes, who is present, time of day and quest flags. */
  world?: Pick<GameWorldState, 'foes' | 'npcsPresent' | 'questFlags' | 'timeOfDay'>;
}

export const CharacterSheetPanel: React.FC<CharacterSheetPanelProps> = ({
  character,
  onUpdateCharacter,
  onRollStat,
  experienceCategory = 'fantasy',
  currentLocation = 'Starting Area',
  recentStoryContext = '',
  selectedModel = '',
  rulesMode = 'narrative',
  world
}) => {
  const full = rulesMode === 'full5e';
  const [physicalDesc, setPhysicalDesc] = useState(character.physicalDescription || '');
  const [isGeneratingAvatar, setIsGeneratingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [portraitsOff, setPortraitsOff] = useState(false);

  const computeModifier = (val: number) => {
    const mod = Math.floor((val - 10) / 2);
    return mod >= 0 ? `+${mod}` : `${mod}`;
  };

  const getModValue = (val: number) => Math.floor((val - 10) / 2);

  const handleToggleEquip = (itemId: string) => {
    onUpdateCharacter(prev => {
      const updatedInv = (prev.inventory || []).map(item => {
        if (item.id === itemId) {
          return { ...item, isEquipped: !item.isEquipped };
        }
        return item;
      });
      return { ...prev, inventory: updatedInv };
    });
  };

  const handleGenerateOrUpdateAvatar = async () => {
    setIsGeneratingAvatar(true);
    setAvatarError(null);

    try {
      const data = await generateAvatarAI({
        characterName: character.name,
        roleClass: character.roleClass,
        raceOrigin: character.raceOrigin,
        category: (experienceCategory || 'fantasy') as ExperienceCategory,
        physicalDescription: physicalDesc || character.physicalDescription,
        recentStoryContext: recentStoryContext,
        model: selectedModel
      });

      if (data && data.avatarUrl) {
        onUpdateCharacter(prev => ({
          ...prev,
          avatarUrl: data.avatarUrl,
          physicalDescription: physicalDesc || prev.physicalDescription
        }));
      } else {
        throw new Error('No avatar image was returned.');
      }
    } catch (err: any) {
      setAvatarError(err.message || 'Failed to generate character avatar.');
      if (err instanceof PortraitsOffError) setPortraitsOff(true);
    } finally {
      setIsGeneratingAvatar(false);
    }
  };

  const statsList = [
    { key: 'str', label: 'STR', name: 'Strength', val: character.stats.str },
    { key: 'dex', label: 'DEX', name: 'Dexterity', val: character.stats.dex },
    { key: 'con', label: 'CON', name: 'Constitution', val: character.stats.con },
    { key: 'int', label: 'INT', name: 'Intelligence', val: character.stats.int },
    { key: 'wis', label: 'WIS', name: 'Wisdom', val: character.stats.wis },
    { key: 'cha', label: 'CHA', name: 'Charisma', val: character.stats.cha }
  ];

  return (
    <div className="rounded-lg bg-[#111118] border border-white/10 p-4 space-y-5 shadow-2xl text-slate-200">
      
      {/* Hero Header & Dramatic Portrait */}
      <div className="space-y-3 border-b border-white/10 pb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <Portrait value={character.avatarUrl} name={character.name} loading={isGeneratingAvatar} className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl border-2 border-amber-500/60 shadow-xl shrink-0 text-2xl" />

            <div>
              <h2 className="text-lg sm:text-xl font-bold text-amber-50 font-serif leading-tight">{character.name}</h2>
              <p className="text-xs text-amber-400/90 font-mono mt-0.5">
                {full ? `Level ${character.level} • ` : ''}{character.raceOrigin} • {character.roleClass}
              </p>
              <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                {character.gender && (
                  <span className="text-[10px] font-mono text-amber-300 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-600/30 flex items-center gap-1 font-semibold">
                    {character.gender}
                  </span>
                )}
                {full && (
                  <>
                    <span className="text-[10px] font-mono text-slate-300 bg-black/40 px-2 py-0.5 rounded border border-white/5 flex items-center gap-1">
                      <Shield className="w-2.5 h-2.5 text-amber-400" />
                      AC {character.armorClass}
                    </span>
                    <span className="text-[10px] font-mono text-slate-300 bg-black/40 px-2 py-0.5 rounded border border-white/5 flex items-center gap-1">
                      <Zap className="w-2.5 h-2.5 text-amber-400" />
                      Init {fmtMod(character.initiativeBonus ?? 0)}
                    </span>
                    <span className="text-[10px] font-mono text-slate-300 bg-black/40 px-2 py-0.5 rounded border border-white/5">
                      Prof {fmtMod(proficiencyBonus(character.level || 1))}
                    </span>
                  </>
                )}
                {character.gold !== undefined && (
                  <span className="text-[10px] font-mono text-amber-200 bg-black/40 px-2 py-0.5 rounded border border-white/5">{character.gold} gold</span>
                )}
              </div>
              {full && (
                <div className="mt-2 space-y-1 text-[10px] font-mono text-slate-400">
                  {(() => {
                    const level = character.level || 1;
                    const xp = character.xp ?? XP_FOR_LEVEL[level] ?? 0;
                    const next = XP_FOR_LEVEL[level + 1];
                    const from = XP_FOR_LEVEL[level] ?? 0;
                    return next ? (
                      <div>
                        <div className="flex justify-between"><span>XP {xp}</span><span>Level {level + 1} at {next}</span></div>
                        <div className="h-1 rounded bg-white/10 overflow-hidden" role="progressbar" aria-valuemin={from} aria-valuemax={next} aria-valuenow={xp} aria-label="Experience">
                          <div className="h-full bg-amber-500" style={{ width: `${Math.min(100, ((xp - from) / (next - from)) * 100)}%` }} />
                        </div>
                      </div>
                    ) : <div>XP {xp} (max level)</div>;
                  })()}
                  <div>Trained: {proficienciesOf(character).join(', ')}</div>
                  {character.hp <= 0 && character.deathSaves && (
                    <div className="text-red-300">Death saves: {'●'.repeat(character.deathSaves.successes)}{'○'.repeat(3 - character.deathSaves.successes)} success, {'●'.repeat(Math.min(3, character.deathSaves.failures))}{'○'.repeat(Math.max(0, 3 - character.deathSaves.failures))} failure</div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* AI Dramatic Avatar Generator & Story Evolution */}
        <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-mono uppercase tracking-widest text-slate-400 font-bold flex items-center gap-1.5">
              <Camera className="w-3 h-3 text-amber-400" />
              Dramatic Cartoon Character Portrait
            </label>
            {character.avatarUrl && (
              <span className="text-[9px] font-mono text-emerald-400 bg-emerald-950/40 border border-emerald-800/40 px-1.5 py-0.5 rounded">
                Story-Synced
              </span>
            )}
          </div>

          <p className="text-[11px] text-slate-400">
            Customize physical details (posture, attire, eyes, heirloom items, scars). A portrait is drawn (DALL-E with an OpenAI key, otherwise the free pollinations.ai engine if you allowed it) as a dramatic cartoonized profile picture matched to where you are in the story.
          </p>

          <textarea
            rows={2}
            value={physicalDesc}
            onChange={(e) => setPhysicalDesc(e.target.value)}
            placeholder="e.g. Simple hotel staff attire with impeccable regal posture, piercing sapphire eyes, carrying an antique heirloom ring..."
            className="w-full bg-[#111118] border border-white/10 rounded p-2 text-xs text-slate-200 focus:outline-none focus:border-amber-600/50 resize-none font-sans"
          />

          {avatarError && (
            <p className="text-[10px] text-red-400 font-mono">{avatarError}</p>
          )}
          {portraitsOff && (
            <button
              type="button"
              className="text-[10px] underline text-amber-300"
              onClick={() => {
                setFreePortraitsAllowed(true);
                setPortraitsOff(false);
                void handleGenerateOrUpdateAvatar();
              }}
            >
              Allow free portraits from pollinations.ai (sends only the appearance text) and draw one
            </button>
          )}

          <div className="flex items-center justify-end">
            <button
              onClick={handleGenerateOrUpdateAvatar}
              disabled={isGeneratingAvatar}
              className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-black text-xs font-bold uppercase tracking-wider transition flex items-center gap-1.5 shadow disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isGeneratingAvatar ? 'animate-spin' : ''}`} />
              {character.avatarUrl ? 'Update Avatar (Reflect Story)' : 'Generate Dramatic Portrait'}
            </button>
          </div>
        </div>
      </div>

      {/* HP Gauge */}
      <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
        <div className="flex items-center justify-between text-xs font-mono">
          <span className="text-slate-300 font-semibold flex items-center gap-1.5">
            <Heart className="w-3.5 h-3.5 text-red-500 fill-red-500/20" />
            Hit Points (Story-Driven)
          </span>
          <span className={`font-bold font-mono ${character.hp <= character.maxHp * 0.3 ? 'text-red-400 animate-pulse' : 'text-amber-400'}`}>
            {character.hp} / {character.maxHp} HP
          </span>
        </div>

        {/* Visual Progress Bar */}
        <div className="w-full h-2.5 bg-[#111118] rounded-full overflow-hidden border border-white/10">
          <div 
            className={`h-full transition-all duration-300 ${
              character.hp <= character.maxHp * 0.3 
                ? 'bg-red-500' 
                : character.hp <= character.maxHp * 0.6 
                ? 'bg-amber-500' 
                : 'bg-gradient-to-r from-emerald-500 to-emerald-400'
            }`}
            style={{ width: `${Math.min(100, Math.max(0, (character.hp / character.maxHp) * 100))}%` }}
          />
        </div>

        <p className="text-[10px] text-slate-500 font-mono">
          Damage and recovery are adjudicated dynamically by the Game Master during combat and story checks.
        </p>
      </div>

      {/* Primary Stats Grid */}
      <div>
        <h3 className="text-[10px] uppercase tracking-[0.2em] text-slate-500 font-bold mb-2">
          Ability Scores & Skill Checks (Click to Roll)
        </h3>
        <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6 gap-1.5 sm:gap-2">
          {statsList.map((st) => (
            <button
              key={st.key}
              onClick={() => onRollStat(st.name, getModValue(st.val))}
              className="p-2 sm:p-2.5 rounded-lg bg-[#0A0A0F] border border-white/10 hover:border-amber-600/50 hover:bg-white/5 active:scale-95 transition flex flex-col items-center justify-center text-center group shadow-sm"
            >
              <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 font-mono group-hover:text-amber-300">
                {st.label}
              </span>
              <span className="text-sm sm:text-base font-extrabold text-amber-300 my-0.5 font-mono">
                {computeModifier(st.val)}
              </span>
              <span className="text-[8px] sm:text-[9px] text-slate-500 font-mono">
                {st.val}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* The scene, as the engine keeps it */}
      {(world?.foes?.length || world?.npcsPresent?.length || world?.questFlags?.length) ? (
        <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2 text-[11px]">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider">
              <Swords className="w-3.5 h-3.5 text-red-400" />
              In this scene
            </span>
            {world?.timeOfDay && <span className="text-[9px] font-mono text-slate-500">{world.timeOfDay}</span>}
          </div>
          {!!world?.foes?.length && (
            <ul className="space-y-1" aria-label="Foes">
              {world.foes.map((f) => (
                <li key={f.id} className="flex items-center gap-2">
                  <span className="text-red-200 font-mono w-32 truncate" title={f.name}>{f.name}</span>
                  <span className="flex-1 h-1.5 rounded bg-white/10 overflow-hidden" aria-hidden="true">
                    <span className="block h-full bg-red-500" style={{ width: `${Math.max(0, Math.min(100, (f.hp / Math.max(1, f.maxHp)) * 100))}%` }} />
                  </span>
                  <span className="text-slate-400 font-mono text-[10px]">{f.hp}/{f.maxHp} HP{full ? `, AC ${f.ac}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
          {!!world?.npcsPresent?.length && (
            <p className="text-slate-300"><span className="text-slate-500">Present: </span>{world.npcsPresent.map((p) => `${p.name}${p.attitude ? ` (${p.attitude})` : ''}`).join(', ')}</p>
          )}
          {!!world?.questFlags?.length && (
            <p className="text-slate-400"><span className="text-slate-500">Story so far: </span>{world.questFlags.map((f) => f.replace(/_/g, ' ')).join(' · ')}</p>
          )}
        </div>
      ) : null}

      {/* Active Status Conditions */}
      <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5 text-purple-400" />
            Active Conditions ({(character.statusEffects || []).length})
          </span>
          <span className="text-[9px] font-mono text-slate-500">Story-Managed</span>
        </div>
        
        {(character.statusEffects || []).length === 0 ? (
          <p className="text-[11px] text-slate-500 italic">No adverse conditions currently active.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {(character.statusEffects || []).map((st, idx) => (
              <span
                key={idx}
                className="px-2 py-0.5 rounded bg-purple-950/80 border border-purple-700/50 text-purple-200 text-[10px] font-mono flex items-center gap-1"
              >
                <Sparkles className="w-2.5 h-2.5 text-purple-400" />
                {st}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Inventory */}
      <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-300 border-b border-white/10 pb-2">
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider">
            <Package className="w-3.5 h-3.5 text-amber-400" />
            Equipment & Inventory ({(character.inventory || []).length})
          </span>
          <span className="text-[9px] font-mono text-slate-500">Story-Managed</span>
        </div>

        {(character.inventory || []).length === 0 ? (
          <p className="text-[11px] text-slate-500 italic">Inventory is empty. Items you discover will appear here automatically.</p>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {(character.inventory || []).map((item) => (
              <div
                key={item.id}
                className="p-2 rounded bg-[#111118] border border-white/5 flex items-center justify-between text-xs group"
              >
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleEquip(item.id)}
                    className={`p-1 rounded border transition ${
                      item.isEquipped 
                        ? 'bg-amber-600/20 text-amber-300 border-amber-600/50' 
                        : 'bg-white/5 text-slate-500 border-white/10 group-hover:text-slate-300'
                    }`}
                    title={item.isEquipped ? 'Equipped (Click to unequip)' : 'Unequipped (Click to equip)'}
                  >
                    <Swords className="w-3 h-3" />
                  </button>
                  <div>
                    <span className={`font-medium ${item.isEquipped ? 'text-amber-300 font-semibold' : 'text-slate-300'}`}>
                      {item.name}
                    </span>
                    {item.description && (
                      <p className="text-[10px] text-slate-500 line-clamp-1">{item.description}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {item.isEquipped && (
                    <span className="text-[9px] font-mono text-amber-400 bg-amber-950/40 border border-amber-800/40 px-1.5 py-0.5 rounded">
                      Equipped
                    </span>
                  )}
                  <span className="text-[10px] text-slate-500 font-mono">
                    x{item.quantity}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-mono pt-1">
          <Info className="w-3 h-3 text-amber-500/70 shrink-0" />
          <span>New loot, relics, and items are added automatically by the narrative engine.</span>
        </div>
      </div>

      {/* Spells */}
      <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-300 border-b border-white/10 pb-2">
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider">
            <BookOpen className="w-3.5 h-3.5 text-blue-400" />
            Spells & Powers ({(character.spells || []).length})
          </span>
          <span className="text-[9px] font-mono text-slate-500">Story-Managed</span>
        </div>

        {full && !!character.spellSlots?.length && (
          <p className="text-[10px] font-mono text-blue-200" aria-label="Spell slots">
            Slots: {character.spellSlots.map((sl) => `level ${sl.level} ${sl.max - sl.used}/${sl.max}`).join(' · ')}
          </p>
        )}
        {(character.spells || []).length === 0 ? (
          <p className="text-[11px] text-slate-500 italic">No spells or magical powers unlocked yet.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {(character.spells || []).map((sp, idx) => (
              <span
                key={idx}
                className="px-2 py-1 rounded bg-blue-950/80 border border-blue-700/50 text-blue-200 text-[10px] font-mono flex items-center gap-1.5"
              >
                <Zap className="w-2.5 h-2.5 text-blue-400" />
                {sp}
              </span>
            ))}
          </div>
        )}
      </div>

    </div>
  );
};
