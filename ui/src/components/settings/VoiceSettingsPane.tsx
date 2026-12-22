import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  KeyRound,
  Mic,
  Play,
  Plus,
  Square,
  Trash2,
  X
} from 'lucide-react';
import { Dialog } from 'radix-ui';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AppConfig, DictationProcessResult, SpeechModelInfo } from '../../lib/types';
import { ShortcutKeyCombo } from '../icons/KeelIcons';
import {
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSelect,
  SettingsSwitch
} from './SettingsPrimitives';

const LANGUAGES = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'it', label: 'Italian' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'nl', label: 'Dutch' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'zh', label: 'Chinese' },
  { value: 'ru', label: 'Russian' },
  { value: 'hi', label: 'Hindi' }
];

export function VoiceSettingsPane({
  draft,
  onUpdate,
  onFlush,
  onOpenShortcuts
}: {
  draft: AppConfig;
  onUpdate: (updater: AppConfig | ((prev: AppConfig) => AppConfig), options?: { immediate?: boolean }) => void;
  onFlush: () => void;
  onOpenShortcuts: () => void;
}): React.JSX.Element {
  const [models, setModels] = useState<SpeechModelInfo[]>([]);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [mics, setMics] = useState<{ deviceId: string; label: string }[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [testResult, setTestResult] = useState<DictationProcessResult | null>(null);
  const [newTerm, setNewTerm] = useState('');
  const [newHeardAs, setNewHeardAs] = useState('');
  const [openAiKey, setOpenAiKey] = useState('');
  const [compatKey, setCompatKey] = useState('');
  const [compatValidUrl, setCompatValidUrl] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);

  const recStopRef = useRef<(() => void) | null>(null);

  const vc = draft.voice;
  const updateVoice = (patch: Partial<AppConfig['voice']>, immediate = false) => {
    onUpdate((prev) => ({ ...prev, voice: { ...prev.voice, ...patch } }), { immediate });
  };

  const refreshCatalog = async () => {
    const list = await engineClient.getVoiceCatalog();
    setModels(list);
  };

  const refreshMics = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const audioIns = devs
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${i + 1}`
        }));
      setMics(audioIns);
    } catch {
      // Ignore permission rejection when enumerating lazily
    }
  };

  useEffect(() => {
    void refreshCatalog();
    void refreshMics();
    return () => {
      recStopRef.current?.();
    };
  }, []);

  const visibleModels = models.filter((m) =>
    vc.model_source === 'cloud' ? m.provider !== 'local' : m.provider === 'local'
  );

  const micOptions = useMemo(
    () => [
      { value: '', label: 'System default' },
      ...mics.map((m) => ({ value: m.deviceId, label: m.label }))
    ],
    [mics]
  );

  const runMicTest = async () => {
    if (testingMic) {
      recStopRef.current?.();
      return;
    }
    setTestResult(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      const res = await engineClient.processDictationTest([], 16_000, null);
      setTestResult(res);
      return;
    }

    setTestingMic(true);
    const collected: number[] = [];
    let stopped = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let timerId: number | null = null;

    const finish = async (sampleRate: number) => {
      if (stopped) return;
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
      stream?.getTracks().forEach((t) => t.stop());
      await ctx?.close().catch(() => {});
      setTestingMic(false);
      setMicLevel(0);
      recStopRef.current = null;
      const samples = collected.slice(0, sampleRate * 10);
      const res = await engineClient.processDictationTest(samples, sampleRate, null);
      setTestResult(res);
    };

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: vc.microphone_device_id ? { deviceId: { exact: vc.microphone_device_id } } : true
      });
      await refreshMics();
      ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      proc.onaudioprocess = (ev) => {
        const ch = ev.inputBuffer.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < ch.length; i += 1) {
          collected.push(ch[i]);
          peak = Math.max(peak, Math.abs(ch[i]));
        }
        setMicLevel(Math.min(1, peak * 3.5));
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      const rate = ctx.sampleRate || 16_000;
      recStopRef.current = () => {
        void finish(rate);
      };
      timerId = window.setTimeout(() => {
        void finish(rate);
      }, 4000);
    } catch {
      setTestingMic(false);
      const res = await engineClient.processDictationTest([], 16_000, null);
      setTestResult(res);
    }
  };

  return (
    <div className="space-y-8">
      <SettingsSection title="Dictation">
        <SettingsRow
          htmlFor="keel-voice-enabled"
          title={
            <span className="inline-flex items-center gap-2">
              <Mic className="size-4 text-muted-foreground" />
              <span>Enable dictation</span>
            </span>
          }
          description="Local & cloud speech-to-text dictation directly into terminal panes and prompts"
        >
          <SettingsSwitch
            id="keel-voice-enabled"
            checked={vc.enabled}
            onCheckedChange={(checked) => updateVoice({ enabled: checked }, true)}
          />
        </SettingsRow>

        <SettingsRow
          title="Shortcut"
          description="Global key combination to start or toggle voice dictation"
        >
          <div className="flex items-center gap-2.5">
            <ShortcutKeyCombo spec={draft.keybindings.dictation || 'Alt+Space'} />
            <button
              type="button"
              onClick={onOpenShortcuts}
              className="cursor-pointer rounded-md border border-[var(--settings-border)] px-2.5 py-1 text-[11.5px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)]"
            >
              Change
            </button>
          </div>
        </SettingsRow>

        <SettingsRow
          title="Activation mode"
          description="Choose whether holding or tapping triggers dictation"
        >
          <SettingsSegmented
            value={(vc.mode as 'auto' | 'hold' | 'toggle') || 'auto'}
            ariaLabel="Dictation mode"
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'hold', label: 'Hold' },
              { value: 'toggle', label: 'Toggle' }
            ]}
            onValueChange={(mode) => updateVoice({ mode }, true)}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Speech model"
        action={
          <SettingsSegmented
            value={(vc.model_source as 'local' | 'cloud') || 'local'}
            ariaLabel="Speech model source"
            options={[
              { value: 'local', label: 'On this computer' },
              { value: 'cloud', label: 'Cloud' }
            ]}
            onValueChange={(source) => updateVoice({ model_source: source }, true)}
          />
        }
      >
        {visibleModels.map((m) => {
          const selected = vc.stt_model === m.id;
          const busyDownload = downloadingId === m.id;
          return (
            <div
              key={m.id}
              className={cn(
                'grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 px-5 py-3.5',
                selected && 'bg-foreground/[0.03]'
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                  <span>{m.label}</span>
                  {m.recommended ? (
                    <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[10.5px] font-medium text-foreground">
                      Recommended
                    </span>
                  ) : null}
                </div>
                <div className="text-[12px] text-muted-foreground">{m.languages_summary}</div>
              </div>

              <span className="text-[11.5px] text-muted-foreground">{m.quality_label}</span>
              <span className="w-16 text-right font-mono text-[11.5px] text-muted-foreground tabular-nums">
                {m.size_mb > 0 ? `${m.size_mb} MB` : 'API'}
              </span>

              <div className="flex items-center justify-end gap-1.5">
                {m.provider === 'local' ? (
                  m.downloaded ? (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await engineClient.deleteVoiceModel(m.id);
                          await refreshCatalog();
                        }}
                        className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        title="Delete model file"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateVoice({ stt_model: m.id }, true)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] px-2.5 text-[11.5px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)]"
                      >
                        {selected ? (
                          <>
                            <Check className="size-3 text-status-success" />
                            In use
                          </>
                        ) : (
                          'Use'
                        )}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busyDownload}
                      onClick={async () => {
                        setDownloadingId(m.id);
                        try {
                          await engineClient.downloadVoiceModel(m.id);
                          await refreshCatalog();
                          updateVoice({ stt_model: m.id }, true);
                          toast.success(`Downloaded ${m.label}.`);
                        } catch (err) {
                          toast.error(String(err));
                        } finally {
                          setDownloadingId(null);
                        }
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] px-2.5 text-[11.5px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)] disabled:opacity-50"
                    >
                      <Download className="size-3" />
                      {busyDownload ? 'Downloading...' : 'Download'}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => updateVoice({ stt_model: m.id }, true)}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] px-2.5 text-[11.5px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)]"
                  >
                    {selected ? (
                      <>
                        <Check className="size-3 text-status-success" />
                        In use
                      </>
                    ) : (
                      'Use'
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {vc.model_source === 'cloud' ? (
          <div className="space-y-3 bg-[var(--settings-card-subtle)] px-5 py-4">
            <div className="flex items-center gap-2 text-xs">
              <KeyRound className="size-3.5 text-muted-foreground" />
              <span className="font-medium text-foreground">OpenAI transcription API key</span>
            </div>
            <div className="flex gap-2">
              <SettingsInput
                type="password"
                value={openAiKey}
                onChange={(e) => setOpenAiKey(e.target.value)}
                placeholder="sk-..."
                className="flex-1 font-mono"
              />
              <button
                type="button"
                disabled={!openAiKey.trim()}
                onClick={async () => {
                  await engineClient.saveProviderSecret('openai_transcription', openAiKey.trim());
                  setOpenAiKey('');
                  toast.success('OpenAI transcription key saved.');
                }}
                className="h-8 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-45"
              >
                Save key
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-[var(--settings-divider)] pt-3 sm:grid-cols-2">
              <SettingsInput
                value={vc.openai_compatible_base_url}
                onChange={(e) => updateVoice({ openai_compatible_base_url: e.target.value })}
                onBlur={onFlush}
                placeholder="OpenAI-compatible base URL (e.g. https://api.groq.com/openai/v1)"
                className="font-mono text-xs"
              />
              <div className="flex gap-2">
                <SettingsInput
                  value={vc.openai_compatible_model}
                  onChange={(e) => updateVoice({ openai_compatible_model: e.target.value })}
                  onBlur={onFlush}
                  placeholder="Model (e.g. whisper-large-v3)"
                  className="flex-1 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const valid = await engineClient.validateOpenAiCompatibleUrl(
                        vc.openai_compatible_base_url
                      );
                      setCompatValidUrl(valid);
                      toast.success(`Endpoint valid: ${valid}`);
                    } catch (err) {
                      toast.error(String(err));
                    }
                  }}
                  className="h-8 cursor-pointer rounded-md border border-[var(--settings-border)] px-2.5 text-xs hover:bg-[var(--settings-nav-hover)]"
                >
                  Verify
                </button>
              </div>
            </div>
            <div className="flex gap-2">
              <SettingsInput
                type="password"
                value={compatKey}
                onChange={(e) => setCompatKey(e.target.value)}
                placeholder="OpenAI-compatible API key (optional for local servers)"
                className="flex-1 font-mono text-xs"
              />
              <button
                type="button"
                disabled={!compatKey.trim()}
                onClick={async () => {
                  await engineClient.saveProviderSecret(
                    'openai_compatible_transcription',
                    compatKey.trim()
                  );
                  setCompatKey('');
                  toast.success('OpenAI-compatible key saved.');
                }}
                className="h-8 cursor-pointer rounded-md border border-[var(--settings-border)] px-3 text-xs hover:bg-[var(--settings-nav-hover)] disabled:opacity-45"
              >
                Save key
              </button>
            </div>
            {compatValidUrl ? (
              <div className="font-mono text-[11px] text-status-success">
                Resolved URL: {compatValidUrl}
              </div>
            ) : null}
          </div>
        ) : null}

        <SettingsRow title="Language" description="Spoken language hint for speech recognition">
          <SettingsSelect
            value={vc.dictation_language}
            options={LANGUAGES}
            ariaLabel="Dictation language"
            onValueChange={(val) => updateVoice({ dictation_language: val }, true)}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Microphone"
        action={
          <button
            type="button"
            onClick={() => void runMicTest()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--settings-border)] bg-[var(--settings-card)] px-2.5 text-[12px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)]"
          >
            {testingMic ? (
              <>
                <Square className="size-3 text-destructive" />
                Stop test
              </>
            ) : (
              <>
                <Play className="size-3" />
                Test microphone
              </>
            )}
          </button>
        }
      >
        <SettingsRow title="Input device" description="Microphone selected for voice dictation">
          <SettingsSelect
            value={vc.microphone_device_id ?? ''}
            options={micOptions}
            ariaLabel="Microphone input device"
            onValueChange={(val) => {
              const id = val || null;
              const label = mics.find((m) => m.deviceId === id)?.label ?? null;
              updateVoice({ microphone_device_id: id, microphone_device_label: label }, true);
            }}
          />
        </SettingsRow>

        {testingMic ? (
          <div className="flex items-center justify-between bg-[var(--settings-card-subtle)] px-5 py-3 text-xs">
            <span className="text-muted-foreground">Listening (4s test)...</span>
            <div className="flex items-center gap-1">
              {Array.from({ length: 9 }).map((_, idx) => (
                <span
                  key={idx}
                  className={cn(
                    'size-2 rounded-full transition-colors',
                    micLevel * 9 > idx ? 'bg-[var(--settings-pick)]' : 'bg-foreground/15'
                  )}
                />
              ))}
            </div>
          </div>
        ) : null}

        {testResult ? (
          <div className="space-y-1.5 bg-[var(--settings-card-subtle)] px-5 py-3.5 text-xs">
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>
                Peak {(testResult.peak * 100).toFixed(0)}% · WAV{' '}
                {(testResult.wav_bytes / 1024).toFixed(1)} KB
              </span>
              <span>
                {testResult.provider_used} · {testResult.elapsed_ms} ms
              </span>
            </div>
            <div className="text-[12px] text-muted-foreground">
              Heard: <span className="text-foreground">{testResult.raw_transcript}</span>
            </div>
            <div className="text-[12px] text-muted-foreground">
              Cleaned:{' '}
              <span className="font-medium text-status-success">
                {testResult.cleaned_transcript}
              </span>
            </div>
          </div>
        ) : null}

        <SettingsRow
          title="Stop after silence"
          description="Automatically stop listening after extended silence"
        >
          <SettingsSelect
            value={String(vc.stop_after_silence_seconds ?? 0)}
            ariaLabel="Stop after silence"
            options={[
              { value: '0', label: 'Off' },
              { value: '30', label: '30 seconds' },
              { value: '60', label: '1 minute' },
              { value: '120', label: '2 minutes' }
            ]}
            onValueChange={(val) => {
              const v = Number(val);
              updateVoice({ stop_after_silence_seconds: v === 0 ? null : v }, true);
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Words & vocabulary">
        <SettingsRow
          htmlFor="keel-voice-filler"
          title="Remove filler words"
          description='Drops filler sounds ("um", "uh", "hmm") using the Rust dictation pipeline'
        >
          <SettingsSwitch
            id="keel-voice-filler"
            checked={vc.remove_filler_words}
            onCheckedChange={(checked) => updateVoice({ remove_filler_words: checked }, true)}
          />
        </SettingsRow>

        <SettingsRow
          htmlFor="keel-voice-repo-hint"
          title="Use the repo name as a hint"
          description="Include the active repository name to bias technical recognition"
        >
          <SettingsSwitch
            id="keel-voice-repo-hint"
            checked={vc.dictation_repo_name_hint}
            onCheckedChange={(checked) => updateVoice({ dictation_repo_name_hint: checked }, true)}
          />
        </SettingsRow>

        <div className="space-y-3 px-5 py-4">
          <div className="text-[13.5px] font-medium text-foreground">Custom vocabulary</div>
          {vc.dictation_terms.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {vc.dictation_terms.map((t, i) => (
                <span
                  key={`${t.term}-${i}`}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--settings-border)] bg-[var(--settings-card-subtle)] px-2.5 py-0.5 text-[11.5px]"
                >
                  <span>{t.term}</span>
                  {t.heard_as ? <span className="text-muted-foreground">← {t.heard_as}</span> : null}
                  <button
                    type="button"
                    onClick={() =>
                      updateVoice(
                        {
                          dictation_terms: vc.dictation_terms.filter((_, idx) => idx !== i)
                        },
                        true
                      )
                    }
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <SettingsInput
              value={newTerm}
              onChange={(e) => setNewTerm(e.target.value)}
              placeholder="Word or phrase (e.g. ConPTY)"
              className="flex-1"
            />
            <SettingsInput
              value={newHeardAs}
              onChange={(e) => setNewHeardAs(e.target.value)}
              placeholder="Heard as (optional)"
              className="w-40"
            />
            <button
              type="button"
              disabled={!newTerm.trim()}
              onClick={() => {
                updateVoice(
                  {
                    dictation_terms: [
                      ...vc.dictation_terms,
                      { term: newTerm.trim(), heard_as: newHeardAs.trim() || null }
                    ]
                  },
                  true
                );
                setNewTerm('');
                setNewHeardAs('');
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] px-3 text-xs font-medium text-foreground hover:bg-[var(--settings-nav-hover)] disabled:opacity-45"
            >
              <Plus className="size-3.5" />
              Add
            </button>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="AI cleanup & hardware">
        <SettingsRow
          htmlFor="keel-voice-cleanup"
          title="AI cleanup"
          description="Fix punctuation, numbers, and spoken corrections using your configured agent"
        >
          <SettingsSwitch
            id="keel-voice-cleanup"
            checked={vc.ai_cleanup}
            onCheckedChange={(checked) => {
              if (checked && !vc.ai_cleanup_consent_agent) {
                setConsentOpen(true);
              } else {
                updateVoice({ ai_cleanup: checked }, true);
              }
            }}
          />
        </SettingsRow>

        {vc.ai_cleanup ? (
          <div className="space-y-3 bg-[var(--settings-card-subtle)] px-5 py-4 text-xs">
            <label className="block space-y-1.5">
              <span className="font-medium text-muted-foreground">Correction word</span>
              <SettingsInput
                value={vc.dictation_correction_word}
                onChange={(e) => updateVoice({ dictation_correction_word: e.target.value })}
                onBlur={onFlush}
                placeholder="scratch that"
                className="w-full"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="font-medium text-muted-foreground">Custom cleanup instructions</span>
              <textarea
                rows={3}
                value={vc.ai_cleanup_instructions}
                onChange={(e) => updateVoice({ ai_cleanup_instructions: e.target.value })}
                onBlur={onFlush}
                placeholder="Fix punctuation, capitalization and spoken numbers..."
                className="w-full rounded-md border border-[var(--settings-border)] bg-[var(--settings-card)] p-2.5 text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-ring"
              />
            </label>
          </div>
        ) : null}

        <SettingsRow
          htmlFor="keel-voice-gpu"
          title="GPU acceleration"
          description="Use GPU hardware acceleration for local speech models when available"
        >
          <SettingsSwitch
            id="keel-voice-gpu"
            checked={vc.speech_gpu !== 'off'}
            onCheckedChange={(checked) => updateVoice({ speech_gpu: checked ? 'auto' : 'off' }, true)}
          />
        </SettingsRow>

        <SettingsRow
          title="Keep model loaded"
          description="Idle duration before unloading the local speech model from memory"
        >
          <SettingsSelect
            value={String(vc.unload_model_after_minutes ?? -1)}
            ariaLabel="Keep model loaded"
            options={[
              { value: '0', label: 'Never (unload right away)' },
              { value: '5', label: '5 minutes' },
              { value: '15', label: '15 minutes' },
              { value: '60', label: '60 minutes' },
              { value: '-1', label: 'Always' }
            ]}
            onValueChange={(val) => {
              const v = Number(val);
              updateVoice({ unload_model_after_minutes: v < 0 ? null : v }, true);
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <Dialog.Root open={consentOpen} onOpenChange={setConsentOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[440px] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-floating-border bg-[var(--dialog-surface)] p-5 text-xs shadow-floating outline-none">
            <Dialog.Title className="text-sm font-semibold text-foreground">
              Enable AI dictation cleanup?
            </Dialog.Title>
            <p className="mt-2 leading-relaxed text-muted-foreground">
              Dictated speech text is sent to your chosen agent/provider to clean punctuation and
              spoken self-corrections. Microphone audio recordings never leave your device unless a
              Cloud speech model is explicitly chosen.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConsentOpen(false)}
                className="h-8 cursor-pointer rounded-md border border-[var(--settings-border)] px-3 hover:bg-[var(--settings-nav-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  updateVoice(
                    {
                      ai_cleanup: true,
                      ai_cleanup_consent_agent: vc.ai_cleanup_agent ?? 'claude'
                    },
                    true
                  );
                  setConsentOpen(false);
                }}
                className="h-8 cursor-pointer rounded-md bg-primary px-3 font-medium text-primary-foreground"
              >
                Turn on
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
