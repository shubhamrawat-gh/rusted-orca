import React, { useEffect, useRef, useState } from 'react';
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

const LANGUAGES = [
  { code: 'auto', label: 'Auto-detect' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ru', label: 'Russian' },
  { code: 'hi', label: 'Hindi' }
];

export function VoiceSettingsPane({
  draft,
  setDraft,
  onOpenShortcuts
}: {
  draft: AppConfig;
  setDraft: React.Dispatch<React.SetStateAction<AppConfig>>;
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
  const updateVoice = (patch: Partial<AppConfig['voice']>) => {
    setDraft((prev) => ({ ...prev, voice: { ...prev.voice, ...patch } }));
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

  const runMicTest = async () => {
    if (testingMic) {
      recStopRef.current?.();
      return;
    }
    setTestResult(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      // Fallback straight through Rust dictation text cleanup test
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
    <div className="space-y-6 text-xs">
      {/* Card 1: Dictation */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5">
        <label className="flex cursor-pointer items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
              <Mic className="size-4 text-muted-foreground" />
              <span>Dictation</span>
            </div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              Local &amp; cloud speech-to-text dictation directly into terminal panes and prompts.
            </div>
          </div>
          <input
            type="checkbox"
            checked={vc.enabled}
            onChange={(e) => updateVoice({ enabled: e.target.checked })}
            className="size-4 rounded border-input"
          />
        </label>

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span className="text-foreground">Shortcut</span>
          <div className="flex items-center gap-2">
            <ShortcutKeyCombo spec={draft.keybindings.dictation || 'Alt+Space'} />
            <button
              type="button"
              onClick={onOpenShortcuts}
              className="cursor-pointer rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent"
            >
              Change
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span className="text-foreground">Mode</span>
          <div className="inline-flex rounded-md border border-border p-0.5">
            {(['auto', 'hold', 'toggle'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updateVoice({ mode: m })}
                className={cn(
                  'cursor-pointer rounded px-2.5 py-1 text-[11px] capitalize transition-colors',
                  vc.mode === m
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Card 2: Speech model */}
      <section className="space-y-4 rounded-[10px] border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[14px] font-semibold text-foreground">Speech model</h3>
          <div className="inline-flex rounded-md border border-border p-0.5">
            {(
              [
                ['local', 'On this computer'],
                ['cloud', 'Cloud']
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => updateVoice({ model_source: id })}
                className={cn(
                  'cursor-pointer rounded px-2.5 py-1 text-[11px] transition-colors',
                  vc.model_source === id
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-border rounded-lg border border-border">
          {visibleModels.map((m) => {
            const selected = vc.stt_model === m.id;
            const busyDownload = downloadingId === m.id;
            return (
              <div
                key={m.id}
                className={cn(
                  'grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 px-3.5 py-2.5',
                  selected && 'bg-accent/50'
                )}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    <span>{m.label}</span>
                    {m.recommended ? (
                      <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                        Recommended
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-muted-foreground">{m.languages_summary}</div>
                </div>

                <span className="text-[11px] text-muted-foreground">{m.quality_label}</span>
                <span className="w-16 text-right font-mono text-[11px] text-muted-foreground">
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
                          onClick={() => updateVoice({ stt_model: m.id })}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-[11px] hover:bg-accent"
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
                            updateVoice({ stt_model: m.id });
                            toast.success(`Downloaded ${m.label}.`);
                          } catch (err) {
                            toast.error(String(err));
                          } finally {
                            setDownloadingId(null);
                          }
                        }}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-[11px] hover:bg-accent disabled:opacity-50"
                      >
                        <Download className="size-3" />
                        {busyDownload ? 'Downloading...' : 'Download'}
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateVoice({ stt_model: m.id })}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-[11px] hover:bg-accent"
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
        </div>

        {vc.model_source === 'cloud' ? (
          <div className="space-y-3 rounded-lg border border-border/80 bg-background/40 p-3.5">
            <div className="flex items-center gap-2">
              <KeyRound className="size-3.5 text-muted-foreground" />
              <span className="font-medium text-foreground">OpenAI transcription API key</span>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={openAiKey}
                onChange={(e) => setOpenAiKey(e.target.value)}
                placeholder="sk-..."
                className="h-8 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-xs outline-none"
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

            <div className="grid grid-cols-1 gap-2 border-t border-border/60 pt-2.5 sm:grid-cols-2">
              <input
                value={vc.openai_compatible_base_url}
                onChange={(e) => updateVoice({ openai_compatible_base_url: e.target.value })}
                placeholder="OpenAI-compatible base URL (e.g. https://api.groq.com/openai/v1)"
                className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none"
              />
              <div className="flex gap-2">
                <input
                  value={vc.openai_compatible_model}
                  onChange={(e) => updateVoice({ openai_compatible_model: e.target.value })}
                  placeholder="Model (e.g. whisper-large-v3)"
                  className="h-8 flex-1 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none"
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
                  className="h-8 cursor-pointer rounded-md border border-border px-2.5 hover:bg-accent"
                >
                  Verify
                </button>
              </div>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={compatKey}
                onChange={(e) => setCompatKey(e.target.value)}
                placeholder="OpenAI-compatible API key (optional for local servers)"
                className="h-8 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-xs outline-none"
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
                className="h-8 cursor-pointer rounded-md border border-border px-3 hover:bg-accent disabled:opacity-45"
              >
                Save key
              </button>
            </div>
            {compatValidUrl ? (
              <div className="font-mono text-[10.5px] text-status-success">
                Resolved URL: {compatValidUrl}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span className="text-foreground">Language</span>
          <select
            value={vc.dictation_language}
            onChange={(e) => updateVoice({ dictation_language: e.target.value })}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Card 3: Microphone & Live Test */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold text-foreground">Microphone</h3>
          <button
            type="button"
            onClick={() => void runMicTest()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent"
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
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground">Input device</span>
          <select
            value={vc.microphone_device_id ?? ''}
            onChange={(e) => {
              const id = e.target.value || null;
              const label = mics.find((m) => m.deviceId === id)?.label ?? null;
              updateVoice({ microphone_device_id: id, microphone_device_label: label });
            }}
            className="h-8 max-w-[260px] rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">System default</option>
            {mics.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        {testingMic ? (
          <div className="flex items-center justify-between rounded-lg border border-border bg-background/50 px-3.5 py-2.5">
            <span className="text-muted-foreground">Listening (4s test)...</span>
            <div className="flex items-center gap-1">
              {Array.from({ length: 9 }).map((_, idx) => (
                <span
                  key={idx}
                  className={cn(
                    'size-2 rounded-full transition-colors',
                    micLevel * 9 > idx ? 'bg-primary' : 'bg-muted'
                  )}
                />
              ))}
            </div>
          </div>
        ) : null}

        {testResult ? (
          <div className="space-y-1.5 rounded-lg border border-border bg-background/50 p-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                Peak {(testResult.peak * 100).toFixed(0)}% · WAV {(testResult.wav_bytes / 1024).toFixed(1)} KB
              </span>
              <span>
                {testResult.provider_used} · {testResult.elapsed_ms} ms
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              Heard: <span className="text-foreground">{testResult.raw_transcript}</span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              Cleaned: <span className="font-medium text-status-success">{testResult.cleaned_transcript}</span>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span className="text-foreground">Stop after silence</span>
          <select
            value={vc.stop_after_silence_seconds ?? 0}
            onChange={(e) => {
              const v = Number(e.target.value);
              updateVoice({ stop_after_silence_seconds: v === 0 ? null : v });
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value={0}>Off</option>
            <option value={30}>30 seconds</option>
            <option value={60}>1 minute</option>
            <option value={120}>2 minutes</option>
          </select>
        </div>
      </section>

      {/* Card 4: Words & Vocabulary */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5">
        <h3 className="text-[14px] font-semibold text-foreground">Words &amp; vocabulary</h3>

        <label className="flex cursor-pointer items-center justify-between gap-4">
          <div>
            <div className="font-medium text-foreground">Remove filler words</div>
            <div className="text-[11px] text-muted-foreground">
              Drops filler sounds (&ldquo;um&rdquo;, &ldquo;uh&rdquo;, &ldquo;hmm&rdquo;) using the Rust dictation pipeline.
            </div>
          </div>
          <input
            type="checkbox"
            checked={vc.remove_filler_words}
            onChange={(e) => updateVoice({ remove_filler_words: e.target.checked })}
            className="size-4 rounded border-input"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-border/60 pt-3">
          <span>Use the repo name as a hint</span>
          <input
            type="checkbox"
            checked={vc.dictation_repo_name_hint}
            onChange={(e) => updateVoice({ dictation_repo_name_hint: e.target.checked })}
            className="size-4 rounded border-input"
          />
        </label>

        <div className="space-y-2 border-t border-border/60 pt-3">
          <div className="font-medium text-foreground">Custom vocabulary</div>
          {vc.dictation_terms.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {vc.dictation_terms.map((t, i) => (
                <span
                  key={`${t.term}-${i}`}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px]"
                >
                  <span>{t.term}</span>
                  {t.heard_as ? <span className="text-muted-foreground">← {t.heard_as}</span> : null}
                  <button
                    type="button"
                    onClick={() =>
                      updateVoice({
                        dictation_terms: vc.dictation_terms.filter((_, idx) => idx !== i)
                      })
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
            <input
              value={newTerm}
              onChange={(e) => setNewTerm(e.target.value)}
              placeholder="Word or phrase (e.g. ConPTY)"
              className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none"
            />
            <input
              value={newHeardAs}
              onChange={(e) => setNewHeardAs(e.target.value)}
              placeholder="Heard as (optional)"
              className="h-8 w-40 rounded-md border border-input bg-background px-2 text-xs outline-none"
            />
            <button
              type="button"
              disabled={!newTerm.trim()}
              onClick={() => {
                updateVoice({
                  dictation_terms: [
                    ...vc.dictation_terms,
                    { term: newTerm.trim(), heard_as: newHeardAs.trim() || null }
                  ]
                });
                setNewTerm('');
                setNewHeardAs('');
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 hover:bg-accent disabled:opacity-45"
            >
              <Plus className="size-3.5" />
              Add
            </button>
          </div>
        </div>
      </section>

      {/* Card 5: Cleanup & Advanced */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5">
        <h3 className="text-[14px] font-semibold text-foreground">AI Cleanup &amp; Advanced</h3>

        <label className="flex cursor-pointer items-center justify-between gap-4">
          <div>
            <div className="font-medium text-foreground">AI cleanup</div>
            <div className="text-[11px] text-muted-foreground">
              Fix punctuation, numbers, and spoken corrections using your configured agent.
            </div>
          </div>
          <input
            type="checkbox"
            checked={vc.ai_cleanup}
            onChange={(e) => {
              if (e.target.checked && !vc.ai_cleanup_consent_agent) {
                setConsentOpen(true);
              } else {
                updateVoice({ ai_cleanup: e.target.checked });
              }
            }}
            className="size-4 rounded border-input"
          />
        </label>

        {vc.ai_cleanup ? (
          <div className="space-y-3 border-t border-border/60 pt-3">
            <label className="block space-y-1">
              <span className="text-muted-foreground">Correction word</span>
              <input
                value={vc.dictation_correction_word}
                onChange={(e) => updateVoice({ dictation_correction_word: e.target.value })}
                placeholder="scratch that"
                className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-muted-foreground">Custom cleanup instructions</span>
              <textarea
                rows={3}
                value={vc.ai_cleanup_instructions}
                onChange={(e) => updateVoice({ ai_cleanup_instructions: e.target.value })}
                placeholder="Fix punctuation, capitalization and spoken numbers..."
                className="w-full rounded-md border border-input bg-background p-2 text-xs outline-none"
              />
            </label>
          </div>
        ) : null}

        <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-border/60 pt-3">
          <span>Use GPU acceleration when available</span>
          <input
            type="checkbox"
            checked={vc.speech_gpu !== 'off'}
            onChange={(e) => updateVoice({ speech_gpu: e.target.checked ? 'auto' : 'off' })}
            className="size-4 rounded border-input"
          />
        </label>

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span>Keep model loaded</span>
          <select
            value={vc.unload_model_after_minutes ?? -1}
            onChange={(e) => {
              const v = Number(e.target.value);
              updateVoice({ unload_model_after_minutes: v < 0 ? null : v });
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value={0}>Never (unload right away)</option>
            <option value={5}>5 minutes</option>
            <option value={15}>15 minutes</option>
            <option value={60}>60 minutes</option>
            <option value={-1}>Always</option>
          </select>
        </div>
      </section>

      <Dialog.Root open={consentOpen} onOpenChange={setConsentOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-border bg-card p-5 text-xs shadow-floating">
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
                className="h-8 cursor-pointer rounded-md border border-border px-3 hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  updateVoice({
                    ai_cleanup: true,
                    ai_cleanup_consent_agent: vc.ai_cleanup_agent ?? 'claude'
                  });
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
