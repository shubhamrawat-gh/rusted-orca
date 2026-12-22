import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { chatCommand, desktopChat } from '../../engine/chat';
import { ArrowLeft, Check, ChevronRight, KeyRound, Plus, Search, Star, X } from 'lucide-react';
import { Dialog, Popover } from 'radix-ui';
import { matchesModelSearch } from '../../lib/modelSearch';
import routes from '../../../../crates/keel-providers/routes.json';
const templates: Record<string, string> = routes.templates;
const icons = new Map(Object.entries(import.meta.glob<string>(
  '../../assets/providers/*.{svg,png,ico}', { eager: true, import: 'default', query: '?url&no-inline' }
)).map(([path, src]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), src]));


export type Service = { id: string; url: string; name: string; ready: boolean; saved: boolean };
export type Model = { id: string; name: string; context: number; reasoning: boolean };
export type Selection = { service: Service; model: Model; effort?: string };

export function recall<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem('keel.chat.' + key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}
export function remember(key: string, value: unknown) {
  localStorage.setItem('keel.chat.' + key, JSON.stringify(value));
}
function same(a: Service, b: Service) {
  return a.id === b.id && a.url === b.url;
}
function identity(s: Selection) {
  return JSON.stringify([s.service.id, s.service.url, s.model.id]);
}

const custom: Service = { id: 'keel-custom', name: '', url: '', ready: false, saved: false };
const popular = ['openai', 'anthropic', 'google', 'openrouter', 'deepinfra', 'deepseek', 'groq'];

export function ModelPicker({ selected, providers, choose, close, anchor, hasHistory }: {
  anchor: HTMLButtonElement | null;
  hasHistory: boolean;
  selected: Selection | null;
  providers: boolean;
  choose: (item: Selection | null) => void;
  close: () => void;
}) {
  const [services, setServices] = useState<Service[]>([]);
  const [target, setTarget] = useState<Service | null>(providers ? null : selected?.service ?? null);
  const [edit, setEdit] = useState(false);
  const [resource, setResource] = useState('');
  const template = target && !target.url ? templates[target.id] : undefined;
  const [key, setKey] = useState('');
  const [query, setQuery] = useState('');
  const [models, setModels] = useState<Model[]>([]);
  const [favorites, setFavorites] = useState<string[]>(() => recall('favorites', []));
  const [recent, setRecent] = useState<Selection[]>(() => recall('recent', []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const compact = !!(target && !edit && anchor && !providers);
  const options = useRef<HTMLDivElement>(null);
  const hover = useRef<HTMLDivElement>(null);
  const currentRow = useRef<HTMLElement | null>(null);
  function pointAt(row: HTMLElement | null) {
    if (!row || !hover.current || !options.current) return;
    currentRow.current = row;
    hover.current.style.transform = 'translateY(' + row.offsetTop + 'px)';
    hover.current.style.height = row.offsetHeight + 'px';
    hover.current.style.opacity = '1';
  }
  useLayoutEffect(() => {
    if (!compact || !options.current) return;
    const list = options.current;
    const row = list.querySelector<HTMLElement>('.kc-item[data-selected=true]') ?? list.querySelector<HTMLElement>('.kc-item');
    currentRow.current = null;
    if (hover.current) hover.current.style.opacity = '0';
    pointAt(row);
    if (row) list.scrollTop = Math.max(0, row.offsetTop - 48);
  }, [compact, query, models, favorites]);
  const [position, setPosition] = useState<CSSProperties>();
  useLayoutEffect(() => {
    if (!compact || !anchor) return;
    function place() {
      const rect = anchor!.getBoundingClientRect();
      const width = Math.min(416, window.innerWidth - 24);
      const above = rect.top - 20;
      if (above < 240) {
        setPosition(undefined);
        return;
      }
      setPosition({
        width, maxHeight: Math.min(450, above),
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        bottom: window.innerHeight - rect.top + 6, top: 'auto', transform: 'none'
      });
    }
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [compact, anchor]);

  useEffect(() => {
    let alive = true;
    setError('');
    setLoading(true);
    if (edit) { setLoading(false); return; }
    const load = target
      ? chatCommand<Model[]>('chat_models', { target }).then(items => {
          if (alive) setModels(items.sort((a, b) => a.name.localeCompare(b.name)));
        })
      : chatCommand<Service[]>('chat_catalog').then(items => {
          const saved = recall<Service[]>('custom', []).map(s =>
            desktopChat() ? s : { ...s, ready: false, saved: false });
          const rank = (s: Service) => s.ready ? -2 : !s.url ? 1 : popular.includes(s.id) ? -1 : 0;
          if (alive) setServices([...saved, ...items].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)));
        });
    load.catch(e => { if (alive) setError(String(e)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [target, edit]);

  function view(next: Service | null, credentials = false) {
    setResource('');
    setTarget(next);
    setEdit(credentials);
    setKey('');
    setQuery('');
    setModels([]);
    setError('');
  }

  async function save(forget = false) {
    if (!target || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await chatCommand<Service>('chat_credentials', {
        target: { id: target.id, url: template ? template.replace(/\{[^}]+\}/, resource.trim()) : target.url.trim() }, name: target.name.trim(),
        key: forget ? null : key.trim() || null, forget
      });
      if ((updated.id === custom.id || templates[updated.id]) && (forget || updated.ready)) {
        const others = recall<Service[]>('custom', []).filter(s => !same(s, updated));
        remember('custom', forget ? others : [updated, ...others]);
      }
      if (selected && same(selected.service, updated)) {
        choose(forget ? null : { ...selected, service: updated });
      }
      if (forget) {
        const remaining = recent.filter(item => !same(item.service, updated));
        remember('recent', remaining);
        setRecent(remaining);
        view(null);
      } else if (!updated.ready) {
        setError('An API key is required for this endpoint.');
      } else {
        view(updated);
      }
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); setKey(''); }
  }

  function pick(item: Selection) {
    const previous = recent.find(r => identity(r) === identity(item));
    if (item.model.reasoning && item.effort === undefined && previous) item = { ...item, effort: previous.effort };
    remember('recent', [item, ...recent.filter(s => identity(s) !== identity(item))].slice(0, 10));
    choose(item);
    close();
  }

  const matches = (item: Selection) => matchesModelSearch(query,
    [item.model.name, item.model.id, item.service.name + ' ' + item.model.name]);
  const rows = target ? models.map(model => ({ service: target, model })).filter(matches) : [];
  const recentRows = recent.filter(item => target && same(item.service, target) && matches(item));
  const fav = (s: Selection) => favorites.includes(identity(s));
  const groups: [string, Selection[]][] = [
    ['Favorites', rows.filter(fav)],
    ['Recent', recentRows.filter(s => !fav(s))],
    [target?.name ?? '', rows.filter(s => !fav(s) && !recentRows.some(r => identity(r) === identity(s)))]
  ];
  const title = edit ? target?.name || 'Custom provider' : target ? 'Choose a model' : 'Providers';
  const manual = query.trim();
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={compact ? "kc-clear" : "kc-shade"} />
      <Dialog.Content className={compact ? 'kc-picker kc-compact' : 'kc-picker'} style={compact ? position : undefined} aria-describedby={undefined}>
        <div className="kc-bar">
          {compact && <label className="kc-search">
            <input autoFocus aria-label="Search models" value={query}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || !options.current) return;
                const rows = Array.from(options.current.querySelectorAll<HTMLElement>('.kc-item'));
                if (event.key === 'Enter') {
                  event.preventDefault();
                  (currentRow.current ?? options.current).querySelector<HTMLButtonElement>('.kc-option')?.click();
                } else if (rows.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
                  event.preventDefault();
                  const next = rows[(rows.indexOf(currentRow.current!) + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
                  pointAt(next);
                  next.scrollIntoView({ block: 'nearest' });
                }
              }} onChange={e => setQuery(e.target.value)}
              placeholder="Search models or enter a model ID" />
          </label>}
          {target && <button aria-label="All providers" disabled={busy} onClick={() => view(null)}><ArrowLeft /></button>}
          {target && !compact && <ProviderIcon service={target} />}
          <Dialog.Title className={compact ? "sr-only" : "min-w-0 flex-1 truncate font-semibold"}>{title}</Dialog.Title>
          {target && !edit && <button aria-label="Connection" onClick={() => view(target, true)}><KeyRound />{!compact && ' Connection'}</button>}
          <Dialog.Close disabled={busy} aria-label="Close picker"><X /></Dialog.Close>
        </div>
        {edit && target ? <form className="kc-fields" onSubmit={e => { e.preventDefault(); void save(); }}>
          {target.id === custom.id && !target.ready && <>
            <label>Provider name<input required placeholder="Local models" value={target.name}
              onChange={e => setTarget({ ...target, name: e.target.value })} /></label>
            <label>OpenAI-compatible base URL<input required type="url" placeholder="http://localhost:11434/v1"
              value={target.url} onChange={e => setTarget({ ...target, url: e.target.value })} /></label>
          </>}
          {template && <label>{template.match(/\{([^}]+)\}/)?.[1]}
            <input required pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" value={resource} onChange={e => setResource(e.target.value)} />
          </label>}
          {(target.id !== custom.id || target.ready) && <p className="break-all">{template?.replace(/\{[^}]+\}/, resource || '...') ?? target.url}</p>}
          <label>API key<input type="password" autoComplete="off" value={key}
            required={!target.ready && target.id !== custom.id} placeholder={target.saved ? 'Replace saved key' : target.id === custom.id ? 'Optional for local servers' : 'Paste your API key'}
            onChange={e => setKey(e.target.value)} /></label>
          <p>{desktopChat() ? 'Keys stay in Windows Credential Manager and are shared with the Keel CLI.' : 'Browser preview keeps your key in memory until you reload the page.'}</p>
          <div className="flex gap-2">
            {(target.saved || (target.id === custom.id && target.ready)) &&
              <button disabled={busy} type="button" onClick={() => {
                if (window.confirm('Remove this connection and its saved Keel key?')) void save(true);
              }}>Disconnect</button>}
            <button className="kc-cta ml-auto" disabled={busy}>{busy ? 'Saving…' : 'Choose model'}<ChevronRight /></button>
          </div>
        </form> : <>
          {!compact && <label className="kc-search"><Search />
            <input key={target?.url ?? 'providers'} autoFocus value={query} onChange={e => setQuery(e.target.value)}
              placeholder={target ? 'Search models or enter a model ID' : 'Search providers'} />
          </label>}
          {hasHistory && (!target || target.url !== selected?.service.url) &&
            <small className="kc-notice">Changing providers starts a new chat.</small>}
          <div className="kc-options" ref={options}>
            {compact && <div ref={hover} className="kc-model-glow" />}
            {!loading && !error && !target && !services.some(s => matchesModelSearch(query, [s.name, s.id])) &&
              <p>No matching providers. Add an OpenAI-compatible endpoint below.</p>}
            {loading && <p>Loading…</p>}
            {!target && <>
              {services.filter(s => matchesModelSearch(query, [s.name, s.id])).map(s =>
                <button className="kc-option" key={s.id + s.url} disabled={!s.url && !templates[s.id]} title={s.url || templates[s.id] || "Requires vendor login or account-specific configuration"} onClick={() => view(s, !s.ready)}>
                  <ProviderIcon service={s} />
                  <span className="truncate">{s.name}</span>
                  {!s.url ? <small className="ml-auto">{templates[s.id] ? 'Account details' : 'Vendor setup'}</small> : s.ready ? <Check className="ml-auto text-emerald-400" /> : <ChevronRight className="ml-auto opacity-50" />}
                </button>)}
            </>}
            {target && groups.map(([heading, items]) => items.length > 0 && <section key={heading}>
              <p>{heading}</p>
              {items.map(item => {
                const id = identity(item);
                const active = !!selected && identity(selected) === id;
                return <div className="kc-item" key={id} data-selected={active}
                  onPointerMove={e => { if (compact && currentRow.current !== e.currentTarget) pointAt(e.currentTarget); }}
                  onFocus={e => { if (compact) pointAt(e.currentTarget); }}>
                  <button className="kc-option" onClick={() => pick(item)} title={item.model.id}>
                    <ProviderIcon service={item.service} />
                    <span className="truncate">{item.model.name || item.model.id}</span>
                    {item.effort && <small className="capitalize">{item.effort}</small>}
                    {active && <Check />}
                    {item.model.context > 0 && <small className="ml-auto">{Math.round(item.model.context / 1000)}k</small>}
                  </button>
                  <button aria-label={'Favorite ' + item.model.name} aria-pressed={fav(item)} onClick={() => {
                    const next = fav(item) ? favorites.filter(x => x !== id) : [...favorites, id];
                    remember('favorites', next);
                    setFavorites(next);
                  }}><Star fill={fav(item) ? 'currentColor' : 'none'} /></button>
                </div>;
              })}
            </section>)}
            {target && manual && !rows.some(s => s.model.id === manual) &&
              <button className="kc-option" onClick={() => pick({ service: target, model: {
                id: manual, name: manual, context: 0, reasoning: false
              } })}><Plus /> Use model ID <span className="truncate">{manual}</span></button>}
            {target && !loading && !manual && !rows.length && <p>Type a model ID above to use it directly.</p>}
          </div>
        </>}
        {!target && <button className="mx-2 mb-2 shrink-0 border-t border-border" onClick={() => view(custom, true)}><Plus /> Add custom provider</button>}
        {error && <div className="kc-error" role="alert">{error}</div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

// Models.dev supplies most marks as single-color silhouettes. Keep the
// multicolor assets intact and tint the silhouettes for both themes.
const accents: Record<string, string> = {
  openai: '#10a37f', anthropic: '#d97757', google: '#4285f4', deepseek: '#528bff',
  openrouter: '#9188fa', deepinfra: '#35b8ae', groq: '#f55036', mistral: '#f59e0b',
  azure: '#168fe7', 'amazon-bedrock': '#f59e0b', alibaba: '#ff6a00',
  aihubmix: '#6d91ff', cohere: '#42b394', 'huggingface': '#f8bd34'
};
const fullColor = new Set(['302ai', 'atomic-chat', 'hpc-ai', 'novita-ai', 'orcarouter',
  'regolo-ai', 'wafer.ai', 'zeldoc', 'zenmux', 'cline-pass', 'gmicloud', 'sakana', 'amd-tokenlab']);

// Keep the URL index small and let one observer request only visible masks.
const masks = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !(target instanceof HTMLElement)) continue;
    target.style.maskImage = 'url("' + target.dataset.mask + '")';
    target.style.visibility = 'visible';
    masks.unobserve(target);
  }
}, { rootMargin: '96px' });

function observeMask(node: HTMLSpanElement | null) {
  if (!node) return;
  masks.observe(node);
  return () => masks.unobserve(node);
}

export function ProviderIcon({ service }: { service: Service }) {
  const src = icons.get(service.id);
  if (!src) return <span className="kc-initial">{service.name.slice(0, 1)}</span>;
  if (fullColor.has(service.id)) return <img alt="" loading="lazy" src={src} className="kc-logo" />;
  const hue = Array.from(service.id).reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  return <span key={src} ref={observeMask} data-mask={src} aria-hidden className="kc-logo kc-logo-tinted" style={{
    visibility: 'hidden',
    backgroundColor: accents[service.id] ?? 'hsl(' + hue + ' 65% 60%)'
  }} />;
}

const levels = ['Default', 'Low', 'Medium', 'High'];

export function ThinkingLevel({ selection, disabled, change, models }: {
  selection: Selection; disabled: boolean;
  change: (selection: Selection) => void; models: () => void;
}) {
  const index = Math.max(0, levels.findIndex(level => level.toLowerCase() === selection.effort));
  const [drag, setDrag] = useState<number | null>(null);
  function update(step: number) {
    if (step === index) return;
    const next = { ...selection, effort: step ? levels[step].toLowerCase() : '' };
    const recent = recall<Selection[]>('recent', []);
    remember('recent', [next, ...recent.filter(item => identity(item) !== identity(next))].slice(0, 10));
    change(next);
  }
  return <Popover.Root>
    <Popover.Trigger disabled={disabled} className="kc-level-trigger" aria-label="Thinking level" title="Thinking level">
      <span key={index}>{levels[index]}</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="kc-thinking" side="top" align="center" sideOffset={9}
        collisionPadding={12} aria-label="Thinking level">
        <div className="kc-thinking-head">
          <strong key={index}>{levels[index]}</strong>
          {index > 0 && <button title="Use the model default" aria-label="Reset thinking level"
            onClick={event => {
              event.currentTarget.closest('.kc-thinking')?.querySelector<HTMLInputElement>('input')?.focus();
              update(0);
            }}>Reset</button>}
        </div>
        <Popover.Close onClick={models} className="kc-thinking-model">
          <span className="truncate">{selection.model.name}</span><ChevronRight />
        </Popover.Close>
        <div className="kc-track" data-max={index === levels.length - 1} data-drag={drag !== null}
          style={{ '--progress': ((drag ?? index) / (levels.length - 1)) * 100 + '%' } as CSSProperties}>
          <div aria-hidden="true">{levels.map(level => <i key={level} />)}</div>
          <input type="range" min={0} max={levels.length - 1} step={0.01} value={drag ?? index}
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(index); }}
            onLostPointerCapture={() => setDrag(null)}
            onKeyDown={e => {
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? levels.length - 1
                : ['ArrowRight', 'ArrowUp'].includes(e.key) ? index + 1
                : ['ArrowLeft', 'ArrowDown'].includes(e.key) ? index - 1 : null;
              if (next !== null) {
                e.preventDefault();
                update(Math.min(levels.length - 1, Math.max(0, next)));
              }
            }}
            aria-label="Reasoning effort" aria-valuetext={levels[index]}
            onChange={e => {
              const value = e.currentTarget.valueAsNumber;
              if (e.currentTarget.matches(':active')) setDrag(value);
              update(Math.round(value));
            }} />
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
