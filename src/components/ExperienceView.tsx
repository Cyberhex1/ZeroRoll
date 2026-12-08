import React, { useState, useRef, useEffect } from 'react';
import { campaignTitle } from '../lib/titles';
import { uid } from '../lib/ids';
import {
  ScrollText,
  User as UserIcon,
  Sparkles,
  Layers
} from 'lucide-react';
import {
  Experience,
  LogMessage,
  DiceRollResult,
  PendingCheck,
  CourseChangeAlert,
} from '../types';
import { getCategoryFallbackActions, pickInspiration } from '../content';
import { NarrativeStream } from './NarrativeStream';
import { CharacterSheetPanel } from './CharacterSheetPanel';
import { DiceRollModal } from './DiceRollModal';
import { rollDice, playAlertSound } from '../lib/diceRoller';
import { activeLocalContext, executeActionTurn, readIntent, generateAvatarAI, getActiveProvider, getLastModelUsedLabel, getProviderKey, refereeAdjudicate } from '../lib/geminiService';
import { complete } from '../ai/router';
import { applyDelta, applyWorld, gateAlerts, nextAlert, rulesModeOf } from '../dnd/applyTurn';
import { leadAlert } from '../dnd/turnParser';
import { PortraitsOffError } from '../lib/portraits';
import { RULES_MODES, deathSave, naturalOf, rollPlan } from '../dnd/rules';
import { RollResult, narratorCheck, planFor, resolveRoll, resultMessage } from '../engine/turn';
import { EngineActed, RESULT_TURN, applyReported, syncSlots } from '../engine/state';
import { engineStep, needsIntent } from '../engine/intent';
import { cleanNarration } from '../dnd/cleanNarration';
import { resolveSkin, skinVars } from '../story/skins';
import { turnRecallScores } from '../memory/recallService';
import { REFEREE_PREFIX, buildDndContext, dndTurns, experienceMemory, maybeSummarizeExperience, memoryFromTurn } from '../dnd/memory';
import { mergeMemories } from '../memory/summarizer';
import { startScene } from '../memory/memoryStore';
import MemoryPanel from '../memory/ui/MemoryPanel';
import { useDialog } from './ui/useDialog';
import { turnDirection } from '../forge/turnContext';
import { updateDirector } from '../forge/director';
import { forgeDebug } from '../forge/debug';
import { SceneReason, buildScenePrompt, getDailyCap, getSceneArtMode, getSceneArtModel, paintScene, picturesToday, sceneMoment, subscribeSceneArtSettings } from '../art/sceneArt';
import { SceneArtJob, SceneArtSlot } from '../art/ui/SceneArtSlot';
import { ReadAloudButton, useVoiceSettingsTick } from '../voice/ui/ReadAloudButton';
import { getVoice, getVoiceMode } from '../voice/voices';
import { speak, stopSpeaking, warmVoice } from '../voice/engine';
import { chapterMarker, storyTimeline } from '../dnd/chapters';
import { ChapterProgressButton, ChaptersDialog, streamDividers } from './ChapterProgress';

const ALERT_ICON: Record<string, string> = { chapter_transition: '📖', story_conclusion: '🏁', ambush: '⚔️', crisis: '🔥', twist: '🌀', opportunity: '✨', course_change: '🧭' };

interface ExperienceViewProps {
  experience: Experience;
  onUpdateExperience: (updated: Experience) => void;
  onBack: () => void;
  selectedModel: string;
  soundEnabled: boolean;
  onStartBookTwo?: (exp: Experience) => void | Promise<void>;
}

export const ExperienceView: React.FC<ExperienceViewProps> = ({
  experience,
  onUpdateExperience: saveExperience,
  onBack,
  selectedModel,
  soundEnabled,
  onStartBookTwo
}) => {
  const [activeTab, setActiveTab] = useState<'narrative' | 'character'>('narrative');
  const [isGenerating, setIsGenerating] = useState(false);
  const [activeRoll, setActiveRoll] = useState<DiceRollResult | null>(null);

  const latestExpRef = useRef(experience);
  const isGeneratingRef = useRef(isGenerating);

  useEffect(() => {
    latestExpRef.current = experience;
  }, [experience]);

  // Every update goes through here, so handlers that run right after one see it.
  const onUpdateExperience = (next: Experience) => {
    latestExpRef.current = next;
    saveExperience(next);
  };

  useEffect(() => {
    isGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  const [continuing, setContinuing] = useState(false);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const dividers = React.useMemo(() => streamDividers(experience), [experience]);
  const chapterHeading = React.useMemo(() => {
    const books = storyTimeline(experience);
    const b = books[books.length - 1];
    const c = b.chapters[b.at - 1];
    return `${b.book > 1 ? `Book ${b.book} · ` : ''}Chapter ${b.at}${c?.title ? ` · ${c.title}` : ''}`;
  }, [experience]);
  const endDialog = useDialog(() => handleDismissAlert(), { labelledBy: 'ending-title', active: experience.activeAlert?.type === 'story_conclusion' });
  const continueBook = async () => {
    if (!onStartBookTwo || continuing) return;
    setContinuing(true);
    try {
      await onStartBookTwo(latestExpRef.current);
    } finally {
      setContinuing(false);
    }
  };
  const mode = rulesModeOf(experience);
  const skin = React.useMemo(() => resolveSkin(experience.category), [experience.category]);
  const pendingPlan = experience.pendingCheck ? planFor(experience.character, experience.pendingCheck, mode) : null;
  const pendingLabel = experience.pendingCheck && experience.pendingCheck.kind !== 'death_save' && experience.pendingCheck.kind !== 'check' && experience.pendingCheck.kind
    ? pendingPlan
      ? `Roll ${pendingPlan.label} (d20 ${pendingPlan.formula.replace(/^\S*d20(kh1|kl1)?/, '') || '+0'}: ${pendingPlan.breakdown}${pendingPlan.roll !== 'normal' ? `, ${pendingPlan.roll}` : ''})`
      : `Cast ${experience.pendingCheck.spell || experience.pendingCheck.skill}${experience.pendingCheck.target ? ` at ${experience.pendingCheck.target}` : ''}`
    : undefined;
  const lockedReason = experience.concluded
    ? experience.concluded.reason === 'death'
      ? `${experience.character.name} has died. The story of this book is over.`
      : `Book ${experience.book ?? 1} has ended.`
    : undefined;

  /* ------------------------------ scene art ------------------------------ */
  const [artJobs, setArtJobs] = useState<Record<string, SceneArtJob>>({});
  const [, setArtTick] = useState(0);
  useEffect(() => subscribeSceneArtSettings(() => setArtTick((t) => t + 1)), []);
  // The player turn of the last picture (painted or attempted), so key moments keep a gap.
  const lastArtTurnRef = useRef<number | undefined>(undefined);
  const openingTriedRef = useRef<string | null>(null);
  const playerTurnsBefore = (logs: LogMessage[], index: number) => logs.slice(0, index).filter((l) => l.sender === 'player' && !l.text.startsWith(REFEREE_PREFIX)).length;
  useEffect(() => {
    const logs = experience.logs;
    const i = logs.map((l) => !!l.sceneArt).lastIndexOf(true);
    lastArtTurnRef.current = i >= 0 ? playerTurnsBefore(logs, i) : undefined;
    // Only when the campaign changes; later turns update the ref as they paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experience.id]);

  const sceneArtReady = () => getActiveProvider() === 'gemini' && !!getProviderKey('gemini') && !!getSceneArtModel();

  /** Paints the picture for one Game Master message and saves it on that message. */
  const paintFor = async (msgId: string, reason: SceneReason) => {
    const exp = latestExpRef.current;
    const msg = exp.logs.find((l) => l.id === msgId);
    if (!msg) return;
    const model = getSceneArtModel();
    const apiKey = getProviderKey('gemini');
    if (getActiveProvider() !== 'gemini' || !apiKey || !model) {
      setArtJobs((j) => ({ ...j, [msgId]: { status: 'error', reason, message: 'No Google image model is usable with this key. Open Settings, Scene art, and press Check image models.' } }));
      return;
    }
    setArtJobs((j) => ({ ...j, [msgId]: { status: 'painting', reason } }));
    try {
      const art = await paintScene({
        apiKey,
        model,
        reason,
        prompt: buildScenePrompt({ category: exp.category, sceneText: msg.text, reason, location: exp.gameWorldState?.currentLocation, hero: exp.character })
      });
      const latest = latestExpRef.current;
      if (latest.id === exp.id) {
        onUpdateExperience({ ...latest, logs: latest.logs.map((l) => (l.id === msgId ? { ...l, sceneArt: art } : l)) });
      }
      setArtJobs((j) => {
        const { [msgId]: _done, ...rest } = j;
        return rest;
      });
    } catch (e) {
      setArtJobs((j) => ({ ...j, [msgId]: { status: 'error', reason, message: e instanceof Error ? e.message : String(e) } }));
    }
  };

  /** Key moments paint on their own, within the daily cap; over the cap the player is told. */
  const autoPaint = (msgId: string, reason: SceneReason, turn: number) => {
    lastArtTurnRef.current = turn;
    if (picturesToday() >= getDailyCap()) {
      setArtJobs((j) => ({ ...j, [msgId]: { status: 'error', reason, message: `today's limit of ${getDailyCap()} pictures is reached (Settings, Scene art). Retry paints this one anyway.` } }));
      return;
    }
    void paintFor(msgId, reason);
  };

  // The opening scene of a new campaign.
  useEffect(() => {
    if (getSceneArtMode() !== 'key' || !sceneArtReady()) return;
    if (openingTriedRef.current === experience.id) return;
    const logs = experience.logs;
    if (logs.some((l) => l.sender === 'player')) return;
    const first = logs.find((l) => l.sender === 'dm');
    if (!first || first.sceneArt) return;
    openingTriedRef.current = experience.id;
    autoPaint(first.id, 'opening', 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experience.id, experience.logs.length]);

  // Read-aloud voice (src/voice): a play button under each reply, and in "read every reply"
  // mode, each new reply is read once it has finished arriving. Replies already in the save
  // when the story opens are not read, except the opening of a story nobody has played yet.
  useVoiceSettingsTick();
  const voiceMode = getVoiceMode();
  const lastDm = [...experience.logs].reverse().find((l) => l.sender === 'dm');
  const voiceSeenRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (voiceSeenRef.current === undefined) {
      const fresh = !experience.logs.some((l) => l.sender === 'player');
      voiceSeenRef.current = fresh ? null : lastDm?.id ?? null;
    }
    if (isGenerating || !lastDm || lastDm.id === voiceSeenRef.current) return;
    voiceSeenRef.current = lastDm.id;
    if (getVoiceMode() === 'auto') void speak(lastDm.text, getVoice(), lastDm.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastDm?.id, isGenerating]);
  useEffect(() => () => stopSpeaking(), [experience.id]);
  // Get the narrator ready while the player reads, so the first Read aloud starts quickly.
  useEffect(() => {
    if (voiceMode === 'off') return;
    const t = setTimeout(() => warmVoice(getVoice()), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceMode, getVoice().id]);

  const renderAfterMessage = (log: LogMessage, isLatestDm: boolean) => (
    <>
      {voiceMode !== 'off' && <ReadAloudButton id={log.id} text={log.text} />}
      {renderSceneArt(log, isLatestDm)}
    </>
  );

  const renderSceneArt = (log: LogMessage, isLatestDm: boolean) => {
    const mode = getSceneArtMode();
    const job = artJobs[log.id];
    if (mode === 'off' && !log.sceneArt && !job) return null;
    const model = getSceneArtModel();
    return (
      <SceneArtSlot
        art={log.sceneArt}
        job={job}
        canPaint={mode !== 'off' && isLatestDm && !isGenerating && model && sceneArtReady() ? { model } : null}
        onPaint={() => void paintFor(log.id, job?.reason as SceneReason || 'asked')}
        onDismissError={() =>
          setArtJobs((j) => {
            const { [log.id]: _gone, ...rest } = j;
            return rest;
          })
        }
      />
    );
  };

  const memoryMeter = React.useMemo(() => buildDndContext(experience, experience.logs, null, activeLocalContext()).meter, [experience]);

  // Show who actually answered, not the picker's label (the cascade can swap models).
  const lastAnsweredBy =
    [...experience.logs].reverse().find((l) => l.sender !== 'player' && l.modelUsed)?.modelUsed ||
    getLastModelUsedLabel();

  // AI Narrative Turn Call
  const handleSendMessage = async (text: string, diceRoll?: DiceRollResult, checkResolved?: boolean) => {
    if (isGeneratingRef.current) return;

    // Append player log
    const currentExp = latestExpRef.current;
    const playerMsg: LogMessage = {
      id: `msg_${uid()}`,
      sender: 'player',
      text,
      timestamp: new Date().toISOString(),
      diceRoll
    };

    const updatedLogs = [...currentExp.logs, playerMsg];
    // If check was resolved, clear pendingCheck in temp experience
    const tempExp: Experience = { 
      ...currentExp, 
      logs: updatedLogs,
      pendingCheck: checkResolved ? null : currentExp.pendingCheck,
      // Campaigns from before inspiration was stored get theirs now and keep it from here on.
      inspiration: currentExp.inspiration ?? pickInspiration(currentExp.category)
    };
    onUpdateExperience(tempExp);

    setIsGenerating(true);

    try {
      // Item 3: read what the player meant, and let the engine act before the narrator does.
      // Rolled results, referee questions and turns with a check waiting skip this.
      let turnExp = tempExp;
      let engineFacts: string[] = [];
      let engineActed: EngineActed = checkResolved ? RESULT_TURN : {};
      if (!checkResolved && !tempExp.pendingCheck && tempExp.character.hp > 0 && !tempExp.concluded && needsIntent(text, tempExp.character, tempExp.gameWorldState)) {
        const lastGm = [...currentExp.logs].reverse().find((l) => l.sender === 'dm')?.text;
        const intent = await readIntent(tempExp.character, tempExp.gameWorldState, text, lastGm);
        const latest = latestExpRef.current;
        if (latest.id !== tempExp.id) return;
        if (intent) {
          const mode = rulesModeOf(tempExp);
          const step = engineStep(intent, tempExp.character, tempExp.gameWorldState, mode);
          const at = new Date().toISOString();
          if (step.kind === 'clarify') {
            onUpdateExperience({ ...latest, logs: [...latest.logs, { id: `msg_${uid()}`, sender: 'dm', text: step.question, timestamp: at }] });
            return;
          }
          if (step.kind === 'roll') {
            // An attack or spell goes straight to the roll card: the narrator speaks once it is rolled.
            const notes: LogMessage[] = step.notes.map((n) => ({ id: `msg_${uid()}`, sender: 'system', text: `🎲 ${n}`, timestamp: at }));
            onUpdateExperience({ ...latest, character: step.character, gameWorldState: step.world, pendingCheck: step.check, logs: [...latest.logs, ...notes] });
            if (soundEnabled) playAlertSound();
            return;
          }
          engineFacts = step.facts;
          engineActed = { potion: intent.action === 'use_item', rest: intent.action === 'rest', fight: !!tempExp.gameWorldState.foes?.length && !['talk', 'look'].includes(intent.action) };
          const downed = mode === 'full5e' && step.character.hp <= 0 && tempExp.character.hp > 0;
          const character = downed ? { ...step.character, deathSaves: { successes: 0, failures: 0 } } : step.character;
          const notes: LogMessage[] = step.facts.map((f) => ({ id: `msg_${uid()}`, sender: 'system', text: `🎲 ${f}`, timestamp: at }));
          turnExp = { ...latest, character, gameWorldState: step.world, logs: [...latest.logs, ...notes] };
          if (step.facts.length || step.character !== tempExp.character || step.world !== tempExp.gameWorldState) onUpdateExperience(turnExp);
        }
      }
      const tempMemory = experienceMemory(tempExp);
      const recallScores = await turnRecallScores(tempMemory, dndTurns(updatedLogs).slice(tempMemory.summarizedThrough));
      // 0.2 Director: at most one short note for this turn, plus fresh-language and names lines (code only).
      const thisTurn = updatedLogs.filter((l) => l.sender === 'player' && !l.text.startsWith(REFEREE_PREFIX)).length;
      const direction = turnDirection(tempExp, thisTurn);
      if (direction.note) forgeDebug('director', thisTurn, direction.note.kind, direction.note.text);
      const data = await executeActionTurn({
        contents: buildDndContext(tempExp, updatedLogs, recallScores, activeLocalContext()).contents,
        category: tempExp.category,
        model: selectedModel,
        systemInstruction: tempExp.customSystemPrompt,
        characterState: turnExp.character,
        world: turnExp.gameWorldState,
        engineFacts,
        rulesMode: rulesModeOf(tempExp),
        diceRoll,
        storyOutline: tempExp.storyOutline,
        inspiration: tempExp.inspiration,
        director: { note: direction.note?.text, language: direction.language, context: direction.context }
      });

      const dmMsg: LogMessage = {
        id: `msg_${uid()}`,
        sender: 'dm',
        text: cleanNarration(data.text, [...currentExp.logs].reverse().find((l) => l.sender === 'dm')?.text) || 'The Game Master pauses thoughtfully...',
        timestamp: new Date().toISOString(),
        modelUsed: data.modelUsed || selectedModel,
        suggestedActions: data.suggestedActions && data.suggestedActions.length > 0
          ? data.suggestedActions
          : getCategoryFallbackActions(experience.category)
      };

      const turnNumber = latestExpRef.current.logs.filter((l) => l.sender === 'player' && !l.text.startsWith(REFEREE_PREFIX)).length;
      // Chapter changes and endings that come too early are held back (playtest D8, D15).
      const alerts = gateAlerts(latestExpRef.current, data.alerts ?? (data.courseChangeAlert ? [data.courseChangeAlert] : []), turnNumber);
      const newAlert: CourseChangeAlert | null = leadAlert(alerts);
      // The same check asked again right after it was rolled is a loop, not a new check (playtest D7).
      const justRolled = checkResolved ? currentExp.pendingCheck : null;
      const repeat = !!(justRolled && data.requiredCheck && justRolled.skill.toLowerCase() === data.requiredCheck.skill.toLowerCase());
      // In a fight, the player picks their own attacks: the narrator can't hand the foes a second turn.
      const newCheck: PendingCheck | null = repeat ? null : narratorCheck(data.requiredCheck, !!engineActed.fight && !!tempExp.gameWorldState.foes?.length);

      // The player may have left this campaign while the reply was on its way (S4).
      const finalExp = latestExpRef.current;
      if (finalExp.id !== tempExp.id) return;
      const mode = rulesModeOf(finalExp);

      // 3. The engine checks what the reply reported (foes, HP in fights, potions, rests, flags),
      // then the hero sheet, world and alerts go through the rules module.
      const engine = applyReported(finalExp.character, finalExp.gameWorldState, data.stateDelta, mode, Math.random, engineActed);
      if (engine.refused.length) console.info('[engine] refused:', engine.refused);
      const sheet = applyDelta(engine.character, engine.delta, mode);
      const updatedChar = syncSlots({ ...sheet.character }, mode);
      // The new look is saved whether or not a portrait is drawn (playtest D20).
      const evoNewDesc = data.avatarEvolution?.evolved ? data.avatarEvolution.updatedPhysicalDescription : undefined;
      if (evoNewDesc) updatedChar.physicalDescription = evoNewDesc;
      const world = applyWorld({ ...finalExp, gameWorldState: engine.world }, engine.delta, alerts, turnNumber);
      const now = new Date().toISOString();
      const ruleNotes: LogMessage[] = [...engine.notes, ...sheet.notes].map((text) => ({ id: `msg_${uid()}`, sender: 'system', text: `🎲 ${text}`, timestamp: now }));
      // Twists, ambushes and chapter titles stay in the log after the alert is dismissed (playtest D21).
      // A chapter change also marks where the new chapter starts, for the chapter list and the divider.
      const movedTo = world.gameWorldState.currentChapter ?? 1;
      const moved = movedTo !== (finalExp.gameWorldState.currentChapter ?? 1);
      const alertNotes: LogMessage[] = alerts.map((a) => ({
        id: `msg_${uid()}`,
        sender: 'system',
        text: `${ALERT_ICON[a.type] ?? '⚡'} ${a.title}${a.subtitle ? `: ${a.subtitle}` : ''}`,
        timestamp: now,
        ...(a.type === 'chapter_transition' && moved ? { marker: chapterMarker(finalExp, movedTo) } : {})
      }));
      // Full 5e: dropping to 0 HP starts death saves, which take over the check slot.
      // The engine may have dropped the hero during the rolled round, before this reply.
      const stillDying = mode === 'full5e' && updatedChar.hp <= 0 && !!updatedChar.deathSaves && !finalExp.concluded;
      const deathCheck: PendingCheck | null = sheet.downed || stillDying
        ? { skill: 'Death Saving Throw', dc: 10, reason: 'The hero is down at 0 HP.', kind: 'death_save' }
        : null;

      // Trigger alert sound if course change alert or required check was fired
      if ((newAlert || newCheck || deathCheck || data.avatarEvolution?.evolved) && soundEnabled) {
        playAlertSound();
      }

      let memory = memoryFromTurn(experienceMemory(finalExp), turnNumber, data.stateDelta, null);
      for (const a of alerts) memory = memoryFromTurn(memory, turnNumber, null, a);
      // A new place or chapter starts a scene; the memory worker summarizes each one (item 5).
      const oldLoc = finalExp.gameWorldState?.currentLocation ?? '';
      const newLoc = world.gameWorldState?.currentLocation ?? '';
      if ((newLoc && newLoc !== oldLoc) || moved) {
        memory = startScene(memory, dndTurns([...finalExp.logs, dmMsg]).length - 1, moved ? `Chapter ${movedTo}: ${newLoc || 'a new chapter'}` : newLoc, oldLoc);
      }
      const afterTurn: Experience = {
        ...finalExp,
        character: updatedChar,
        ...world,
        memory,
        logs: [...finalExp.logs, dmMsg, ...alertNotes, ...ruleNotes],
        activeAlert: nextAlert(checkResolved ? null : finalExp.activeAlert, newAlert),
        pendingCheck: deathCheck || newCheck || (checkResolved ? null : finalExp.pendingCheck),
        director: updateDirector(finalExp, { text: dmMsg.text, check: !!data.requiredCheck, hpDelta: engine.delta?.hpDelta ?? 0 }, turnNumber, direction.note)
      };
      onUpdateExperience(afterTurn);
      // Scene art for key moments, painted after the turn is on screen (never delays the reply).
      if (getSceneArtMode() === 'key' && sceneArtReady()) {
        const reason = sceneMoment({
          turn: turnNumber,
          lastArtTurn: lastArtTurnRef.current,
          previousLocation: finalExp.gameWorldState?.currentLocation,
          delta: data.stateDelta,
          alerts,
          transformed: !!data.avatarEvolution?.evolved
        });
        if (reason) autoPaint(dmMsg.id, reason, turnNumber);
      }
      // A new portrait is drawn after the turn is on screen, so the reply never waits for it.
      if (data.avatarEvolution?.evolved) {
        void generateAvatarAI({
          characterName: updatedChar.name,
          gender: updatedChar.gender,
          roleClass: updatedChar.roleClass,
          raceOrigin: updatedChar.raceOrigin,
          category: afterTurn.category,
          physicalDescription: updatedChar.physicalDescription,
          recentStoryContext: `${finalExp.logs.slice(-2).map((l) => l.text).join('\n')}\n${dmMsg.text}`,
          model: selectedModel
        })
          .then((r: any) => {
            const latest = latestExpRef.current;
            if (r?.avatarUrl && latest.id === afterTurn.id) onUpdateExperience({ ...latest, character: { ...latest.character, avatarUrl: r.avatarUrl } });
          })
          .catch((evoErr: unknown) => {
            if (!(evoErr instanceof PortraitsOffError)) console.warn('Auto avatar evolution error:', evoErr);
          });
      }
      // The memory worker runs after the reply is on screen, so it never slows a turn.
      void maybeSummarizeExperience(afterTurn, complete).then((apply) => {
        if (apply && latestExpRef.current.id === afterTurn.id) onUpdateExperience(apply(latestExpRef.current));
      });
    } catch (err: any) {
      console.error('Narrative turn error:', err);
      const isLoadError = err.message === 'Load failed' || err.message === 'Failed to fetch';
      const cleanMessage = isLoadError
        ? 'Network connectivity issue. Please check your connection and try sending your turn again.'
        : (err.message || 'Failed to reach AI Game Master.');

      const errLog: LogMessage = {
        id: `msg_err_${uid()}`,
        sender: 'system',
        text: `⚠️ System Note: ${cleanMessage}`,
        timestamp: new Date().toISOString()
      };
      const finalExp = latestExpRef.current;
      onUpdateExperience({ ...finalExp, logs: [...finalExp.logs, errLog] });
    } finally {
      setIsGenerating(false);
    }
  };

  // Rules Referee: its own prompt and the real hero sheet. Its exchange is kept out of
  // the narrator's transcript (S13).
  const handleAdjudicateAction = async (actionText: string) => {
    if (isGeneratingRef.current) return;

    const currentExp = latestExpRef.current;
    const playerMsg: LogMessage = {
      id: `msg_${uid()}`,
      sender: 'player',
      text: `${REFEREE_PREFIX} ${actionText}`,
      timestamp: new Date().toISOString()
    };
    onUpdateExperience({ ...currentExp, logs: [...currentExp.logs, playerMsg] });
    setIsGenerating(true);

    try {
      const data = await refereeAdjudicate({
        action: actionText,
        character: currentExp.character,
        category: currentExp.category,
        rulesMode: rulesModeOf(currentExp),
        world: currentExp.gameWorldState
      });
      const finalExp = latestExpRef.current;
      if (finalExp.id !== currentExp.id) return;
      onUpdateExperience({
        ...finalExp,
        logs: [...finalExp.logs, { id: `msg_${uid()}`, sender: 'adjudicator', text: data.text || 'No ruling came back. Try again.', timestamp: new Date().toISOString(), modelUsed: data.modelUsed }]
      });
    } catch (err: any) {
      const finalExp = latestExpRef.current;
      onUpdateExperience({ ...finalExp, logs: [...finalExp.logs, { id: `msg_err_${uid()}`, sender: 'system', text: `⚠️ System Note: ${err?.message || 'The Rules Referee could not answer.'}`, timestamp: new Date().toISOString() }] });
    } finally {
      setIsGenerating(false);
    }
  };

  /** Rolls a check under the campaign's rules mode. Spells that need no d20 are resolved by the engine right away. */
  const rollCheck = (check: PendingCheck) => {
    const exp = latestExpRef.current;
    if (check.kind === 'death_save') {
      setActiveRoll(rollPlan({ ability: 'con', modifier: 0, proficient: false, formula: '1d20', breakdown: 'no modifier' }, 'Death Saving Throw (DC 10)'));
      return;
    }
    const plan = planFor(exp.character, check, rulesModeOf(exp));
    if (!plan) {
      applyEngineResult(resolveRoll(exp.character, exp.gameWorldState, check, rulesModeOf(exp)));
      return;
    }
    setActiveRoll(rollPlan({ ability: 'wis', modifier: plan.modifier, proficient: false, formula: plan.formula, breakdown: plan.breakdown }, `${plan.label}, ${plan.breakdown}${plan.roll !== 'normal' ? `, ${plan.roll}` : ''}`, plan.roll));
  };

  /** Puts what the engine decided on the sheet, then sends the facts to the narrator. */
  const applyEngineResult = (r: RollResult, dice?: DiceRollResult) => {
    const exp = latestExpRef.current;
    const mode = rulesModeOf(exp);
    const downed = mode === 'full5e' && r.downed;
    onUpdateExperience({
      ...exp,
      character: downed ? { ...r.character, deathSaves: { successes: 0, failures: 0 } } : r.character,
      gameWorldState: r.world
    });
    // Let the state land before the narrator hears about it.
    setTimeout(() => handleSendMessage(resultMessage(r), dice, true), 0);
  };

  // Stat Roll Trigger. While a check is pending every roll button rolls that check (S7).
  const handleRollStat = (statName: string, modifier: number) => {
    const pending = latestExpRef.current.pendingCheck;
    if (pending) {
      rollCheck(pending);
      return;
    }
    setActiveRoll(rollDice(`1d20${modifier >= 0 ? '+' : ''}${modifier}`, /\bcheck$/i.test(statName) ? statName : `${statName} check`));
  };

  // Quick Roll D20
  const handleQuickRollD20 = () => {
    handleRollStat('d20 roll', 0);
  };

  // Handle Forced Check Roll
  const handlePerformCheckRoll = (check: PendingCheck) => rollCheck(check);

  // Apply dice roll to story and ask Game Master to narrate consequences
  const handleApplyRoll = (result: DiceRollResult) => {
    setActiveRoll(null);
    const exp = latestExpRef.current;
    const currentCheck = exp.pendingCheck;

    if (currentCheck?.kind === 'death_save') {
      const natural = naturalOf(result);
      const saved = deathSave(exp.character.deathSaves ?? { successes: 0, failures: 0 }, natural);
      const character = {
        ...exp.character,
        deathSaves: saved.result === 'continue' ? saved.saves : undefined,
        hp: saved.result === 'revived' ? 1 : exp.character.hp
      };
      const dead = saved.result === 'dead';
      const nextCheck: PendingCheck | null = saved.result === 'continue' ? currentCheck : null;
      onUpdateExperience({
        ...exp,
        character,
        pendingCheck: nextCheck,
        concluded: dead ? { reason: 'death', at: new Date().toISOString() } : exp.concluded ?? null
      });
      if (saved.result !== 'continue') {
        // Let the state land before the narrator hears about it.
        setTimeout(() => handleSendMessage(`🎲 [DEATH SAVE] ${saved.text} Narrate what happens.`, result, true), 0);
      } else {
        const exp2 = latestExpRef.current;
        onUpdateExperience({ ...exp2, logs: [...exp2.logs, { id: `msg_${uid()}`, sender: 'system', text: `🎲 ${saved.text}`, timestamp: new Date().toISOString(), diceRoll: result }] });
      }
      return;
    }

    let rollPrompt = '';
    if (currentCheck) {
      applyEngineResult(resolveRoll(exp.character, exp.gameWorldState, currentCheck, rulesModeOf(exp), naturalOf(result), result.total), result);
      return;
    } else {
      // A free roll says what it was for: the player's last action (playtest D25).
      const lastAction = [...exp.logs].reverse().find((l) => l.sender === 'player' && !l.text.startsWith('🎲') && !l.text.startsWith(REFEREE_PREFIX))?.text;
      rollPrompt = `🎲 [DICE ROLL] I rolled ${result.reason || 'a check'} (${result.formula}) -> Total: ${result.total}.${lastAction ? ` It is for what I was just doing: "${lastAction.slice(0, 200)}".` : ''} Narrate what this roll means.`;
    }

    handleSendMessage(rollPrompt, result, !!currentCheck);
  };

  // Dismiss Course Change Alert. The chapter already advanced when the transition arrived.
  const handleDismissAlert = () => {
    onUpdateExperience({ ...latestExpRef.current, activeAlert: null });
  };

  return (
    <div
      className="min-h-[calc(100dvh-56px)] text-slate-200 p-2 sm:p-4 lg:p-6 space-y-3 sm:space-y-4"
      style={{
        ...(skinVars(skin) as React.CSSProperties),
        // The category skin (D&D skins are per category): background, pattern and accent.
        background: 'color-mix(in srgb, var(--sk-bg) 70%, #0F0F12)',
        backgroundImage: 'var(--sk-pattern)',
        backgroundSize: 'var(--sk-pattern-size)'
      }}
    >
      
      {/* Top Experience Sub-Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 p-2.5 sm:p-3 rounded-lg bg-[#111118] border border-white/10 shadow-xl" style={{ borderTop: '2px solid var(--sk-accent)' }}>
        <div className="flex items-center justify-between sm:justify-start gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={onBack}
              className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-amber-300 border border-white/10 text-xs font-semibold flex items-center gap-1.5 transition shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="hidden xs:inline">Experiences</span>
            </button>

            <div>
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h2 className="text-xs sm:text-base font-bold truncate max-w-[180px] xs:max-w-[240px] sm:max-w-none" style={{ fontFamily: 'var(--sk-font-heading)', color: 'var(--sk-accent)' }}>
                  {campaignTitle(experience.title)}
                </h2>
                <span className="px-1.5 py-0.5 text-[8px] sm:text-[9px] font-mono uppercase font-bold rounded bg-white/5 text-amber-400 border border-white/10 shrink-0">
                  {experience.category.replace('_', ' ')}
                </span>
              </div>
              <p className="text-[10px] sm:text-xs text-slate-400 font-sans">
                Hero: <strong className="text-slate-200">{experience.character.name}</strong> ({experience.character.roleClass}) • <span className="text-emerald-400 font-mono">HP: {experience.character.hp}/{experience.character.maxHp}</span>
              </p>
            </div>
          </div>
        </div>

        {/* Book and chapter progress; opens the chapter list. */}
        <ChapterProgressButton experience={experience} onOpen={() => setChaptersOpen(true)} />

        {/* Right Status & Mobile View Switcher Tabs */}
        <div className="flex items-center justify-between sm:justify-end gap-2 pt-1 sm:pt-0 border-t border-white/5 sm:border-t-0">
          <span className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-slate-400" title={RULES_MODES[mode].blurb}>
            Rules <span className="text-slate-200">{RULES_MODES[mode].name}</span>
          </span>

          {/* Desktop/Mobile View Switcher Tabs */}
          <div className="w-full sm:w-auto grid grid-cols-2 sm:flex items-center gap-1 bg-[#0A0A0F] p-1 rounded-lg border border-white/10 lg:hidden">
            <button
              onClick={() => setActiveTab('narrative')}
              className={`py-1.5 px-3 rounded-md text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
                activeTab === 'narrative' ? 'bg-amber-600 text-black font-bold shadow-sm' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ScrollText className="w-3.5 h-3.5" />
              <span>Story</span>
            </button>

            <button
              onClick={() => setActiveTab('character')}
              className={`py-1.5 px-3 rounded-md text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
                activeTab === 'character' ? 'bg-amber-600 text-black font-bold shadow-sm' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>Hero Sheet</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Grid Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-5">
        
        {/* Left Column (Narrative stream always visible on desktop, tab-switched on mobile) */}
        <div className={`lg:col-span-8 space-y-5 ${activeTab === 'character' ? 'hidden lg:block' : ''}`}>
          <NarrativeStream
            logs={experience.logs}
            onSendMessage={handleSendMessage}
            onAdjudicateAction={handleAdjudicateAction}
            onQuickRollD20={handleQuickRollD20}
            isGenerating={isGenerating}
            activeModelName={lastAnsweredBy}
            experienceCategory={experience.category}
            pendingCheck={experience.pendingCheck}
            activeAlert={experience.activeAlert}
            onDismissAlert={handleDismissAlert}
            onPerformCheckRoll={handlePerformCheckRoll}
            characterStats={experience.character.stats}
            checkModifierLabel={pendingPlan ? `${pendingPlan.formula.replace(/^\S*d20(kh1|kl1)?/, '') || '+0'}: ${pendingPlan.breakdown}${experience.pendingCheck?.roll && mode === 'full5e' ? `, ${experience.pendingCheck.roll}` : ''}` : undefined}
            checkButtonLabel={pendingLabel}
            lockedReason={lockedReason}
            renderAfterMessage={renderAfterMessage}
            dividers={dividers}
            chapterHeading={chapterHeading}
            lockedAction={
              onStartBookTwo ? (
                <button type="button" onClick={continueBook} disabled={continuing} className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-black font-semibold disabled:opacity-50">
                  {continuing ? 'Writing the next book…' : `Continue to Book ${(experience.book ?? 1) + 1}`}
                </button>
              ) : null
            }
          />
        </div>

        {/* Right Column (Character sheet always visible on desktop, tab-switched on mobile) */}
        <div className={`lg:col-span-4 ${activeTab !== 'character' ? 'hidden lg:block' : ''}`}>
          <CharacterSheetPanel
            character={experience.character}
            onUpdateCharacter={(updater) => onUpdateExperience({ 
              ...latestExpRef.current, 
              character: updater(latestExpRef.current.character) 
            })}
            onRollStat={handleRollStat}
            experienceCategory={experience.category}
            currentLocation={experience.gameWorldState?.currentLocation || 'Starting Area'}
            recentStoryContext={experience.logs.slice(-3).map(l => `${l.sender}: ${l.text}`).join('\n')}
            selectedModel={selectedModel}
            rulesMode={mode}
            world={experience.gameWorldState}
          />
          <details className="mt-4 rounded-lg border border-white/10 bg-[#0A0A0F] p-3">
            <summary className="cursor-pointer text-xs font-semibold text-amber-400">
              Memory{experienceMemory(experience).pending.length ? ` (${experienceMemory(experience).pending.length} new)` : ''}
            </summary>
            <div className="pt-3 text-slate-200">
              <MemoryPanel
                memory={experienceMemory(experience)}
                meter={memoryMeter}
                turn={experience.logs.filter((l) => l.sender === 'player').length}
                onChange={(memory) => onUpdateExperience({ ...latestExpRef.current, memory })}
                onMerge={async () => {
                  const cur = latestExpRef.current;
                  try {
                    const r = await mergeMemories(experienceMemory(cur), cur.logs.length, complete);
                    if (!r.ok) return 'The model did not send a usable list, so nothing changed. Try again.';
                    const latest = latestExpRef.current;
                    onUpdateExperience({ ...latest, memory: { ...experienceMemory(latest), entries: r.memory.entries } });
                    return null;
                  } catch (e) {
                    return e instanceof Error ? e.message : String(e);
                  }
                }}
              />
            </div>
          </details>
        </div>

      </div>

      {chaptersOpen && <ChaptersDialog experience={experience} onClose={() => setChaptersOpen(false)} />}

      {/* Dice Roll Modal */}
      {activeRoll && (
        <DiceRollModal
          rollResult={activeRoll}
          onClose={() => setActiveRoll(null)}
          onApplyRoll={handleApplyRoll}
          soundEnabled={soundEnabled}
          mandatory={!!experience.pendingCheck}
        />
      )}

      {/* Story Conclusion Modal */}
      {experience.activeAlert?.type === 'story_conclusion' && (
        <div className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-md flex items-center justify-center p-4" {...endDialog.overlayProps}>
          <div className="bg-[#111118] border border-amber-500/30 rounded-xl p-6 sm:p-8 max-w-lg w-full text-center space-y-6 shadow-2xl relative overflow-hidden" {...endDialog.dialogProps}>
            <div className="absolute inset-0 bg-gradient-to-b from-amber-500/10 via-transparent to-purple-900/10 pointer-events-none" />
            
            <Sparkles className="w-12 h-12 text-amber-400 mx-auto animate-pulse" />
            
            <div className="space-y-2 relative z-10">
              <h2 id="ending-title" className="text-2xl sm:text-3xl font-serif font-bold text-amber-50">
                {experience.activeAlert.title}
              </h2>
              <p className="text-amber-200/80 font-medium">
                {experience.activeAlert.subtitle}
              </p>
              {experience.activeAlert.description && (
                <p className="text-sm text-slate-300 mt-4 leading-relaxed">
                  {experience.activeAlert.description}
                </p>
              )}
            </div>

            <div className="pt-4 flex flex-col gap-3 relative z-10">
              {onStartBookTwo && (
                <button
                  onClick={continueBook}
                  disabled={continuing}
                  className="disabled:opacity-50 w-full py-3 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-black font-bold font-serif transition shadow-[0_0_15px_rgba(217,119,6,0.3)] hover:shadow-[0_0_25px_rgba(217,119,6,0.5)] flex items-center justify-center gap-2"
                >
                  <Layers className="w-5 h-5" />
                  {continuing ? 'Writing the next book…' : `Continue to Book ${(experience.book ?? 1) + 1}`}
                </button>
              )}
              
              <button
                onClick={onBack}
                className="w-full py-2.5 px-4 rounded-lg bg-white/10 hover:bg-white/15 border border-white/20 text-slate-200 font-semibold transition"
              >
                Start a New Experience
              </button>

              <button
                onClick={() => {
                  handleDismissAlert();
                  setChaptersOpen(true);
                }}
                className="w-full py-2 px-4 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-sm font-medium transition"
              >
                Look back at the chapters
              </button>

              <button
                onClick={handleDismissAlert}
                className="w-full py-2 px-4 rounded-lg text-slate-400 hover:text-slate-200 text-sm font-medium transition"
              >
                Close & Review Logs
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
