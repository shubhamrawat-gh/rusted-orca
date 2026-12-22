import React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Select, Switch } from 'radix-ui';
import { cn } from '../../lib/cn';

const EMPTY_VALUE_SENTINEL = '__keel_empty__';

export interface SelectOption {
  value: string;
  label: string;
}

/** Top header block for a settings section page (title, subtitle, and optional right action). */
export function SettingsPageHeader({
  title,
  description,
  action
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}): React.JSX.Element {
  return (
    <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-foreground leading-tight">
          {title}
        </h1>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2 pt-0.5">{action}</div> : null}
    </header>
  );
}

/** Section subheading paired with a single elevated surface card and hairline row dividers. */
export function SettingsSection({
  title,
  description,
  action,
  divided = true,
  className,
  children
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  divided?: boolean;
  className?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="space-y-2.5">
      {title || description || action ? (
        <div className="flex items-end justify-between gap-4 px-0.5">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-[13.5px] font-medium text-foreground/95">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-[12px] text-muted-foreground">{description}</p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      <div
        className={cn(
          'overflow-hidden rounded-[12px] border border-[var(--settings-border)] bg-[var(--settings-card)]',
          divided && 'divide-y divide-[var(--settings-divider)]',
          className
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** Horizontal setting row with label + description on the left and right-aligned control. */
export function SettingsRow({
  title,
  description,
  badge,
  htmlFor,
  align = 'center',
  className,
  children
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  htmlFor?: string;
  align?: 'center' | 'start';
  className?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const titleEl = htmlFor ? (
    <label htmlFor={htmlFor} className="cursor-pointer text-[13.5px] font-medium text-foreground">
      {title}
    </label>
  ) : (
    <div className="text-[13.5px] font-medium text-foreground">{title}</div>
  );

  return (
    <div
      className={cn(
        'flex flex-col gap-3 px-5 py-4 sm:flex-row sm:justify-between sm:gap-8',
        align === 'center' ? 'sm:items-center' : 'sm:items-start',
        className
      )}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          {titleEl}
          {badge}
        </div>
        {description ? (
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:justify-end">{children}</div>
    </div>
  );
}

/** Accessible pill toggle switch matching desktop settings ergonomics. */
export function SettingsSwitch({
  id,
  checked,
  onCheckedChange,
  disabled,
  ariaLabel
}: {
  id?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}): React.JSX.Element {
  return (
    <Switch.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        'group relative inline-flex h-[20px] w-[36px] shrink-0 cursor-pointer items-center rounded-full border border-transparent p-[2px] transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--settings-card)]',
        'active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45',
        checked
          ? 'bg-[var(--settings-pick)]'
          : 'bg-foreground/22 hover:bg-foreground/28'
      )}
    >
      <Switch.Thumb
        className={cn(
          'pointer-events-none block size-[16px] rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.35)] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]',
          checked ? 'translate-x-[16px]' : 'translate-x-0'
        )}
      />
    </Switch.Root>
  );
}

/** Quiet inline dropdown select using Radix Select (maps empty-string values safely). */
export function SettingsSelect({
  id,
  value,
  options,
  onValueChange,
  ariaLabel,
  placeholder,
  className,
  variant = 'inline'
}: {
  id?: string;
  value: string;
  options: SelectOption[];
  onValueChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  variant?: 'inline' | 'field';
}): React.JSX.Element {
  const encodedValue = value === '' ? EMPTY_VALUE_SENTINEL : value;
  return (
    <Select.Root
      value={encodedValue}
      onValueChange={(next) => onValueChange(next === EMPTY_VALUE_SENTINEL ? '' : next)}
    >
      <Select.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          'inline-flex cursor-pointer items-center justify-between gap-2 rounded-md text-[13px] font-medium text-foreground transition-colors outline-none',
          'focus-visible:ring-2 focus-visible:ring-ring',
          variant === 'inline'
            ? 'h-8 px-2.5 py-1 hover:bg-foreground/[0.06] data-[state=open]:bg-foreground/[0.08]'
            : 'h-8 w-full border border-[var(--settings-border)] bg-[var(--settings-card-subtle)] px-2.5 text-xs hover:border-foreground/20',
          className
        )}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          align="end"
          className="z-50 max-h-64 min-w-[168px] overflow-hidden rounded-[10px] border border-floating-border bg-popover p-1 text-popover-foreground shadow-floating"
        >
          <Select.Viewport className="space-y-0.5">
            {options.map((opt) => {
              const encodedOpt = opt.value === '' ? EMPTY_VALUE_SENTINEL : opt.value;
              return (
                <Select.Item
                  key={encodedOpt}
                  value={encodedOpt}
                  className="relative flex cursor-pointer items-center justify-between gap-3 rounded-[6px] py-1.5 pr-2.5 pl-2.5 text-[12.5px] text-popover-foreground outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <Select.ItemText>{opt.label}</Select.ItemText>
                  <Select.ItemIndicator>
                    <Check className="size-3.5 text-[var(--settings-pick)]" />
                  </Select.ItemIndicator>
                </Select.Item>
              );
            })}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

/** Compact segmented pill selector for 2-3 mutually exclusive modes. */
export function SettingsSegmented<T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onValueChange: (value: T) => void;
  ariaLabel?: string;
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-lg border border-[var(--settings-border)] bg-[var(--settings-card-subtle)] p-0.5"
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              'cursor-pointer rounded-[6px] px-2.5 py-1 text-[12px] transition-colors outline-none',
              'focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-[var(--settings-nav-active)] font-medium text-foreground shadow-[0_1px_1px_rgb(0_0_0/0.12)]'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Compact selectable preview thumbnail card with corner check badge. */
export function SettingsVisualCard({
  selected,
  label,
  onClick,
  preview
}: {
  selected: boolean;
  label: string;
  onClick: () => void;
  preview: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'group relative flex w-[118px] cursor-pointer flex-col items-center rounded-[10px] border p-1.5 pb-2 transition-colors outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
        selected
          ? 'border-[var(--settings-pick)]/70 bg-foreground/[0.04]'
          : 'border-[var(--settings-border)] bg-foreground/[0.02] hover:border-foreground/20 hover:bg-foreground/[0.04]'
      )}
    >
      <div className="relative h-[56px] w-full overflow-hidden rounded-[6px] border border-[var(--settings-border)]">
        {preview}
        {selected ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 inline-flex size-4 items-center justify-center rounded-full bg-[var(--settings-pick)] text-white shadow-sm"
          >
            <Check className="size-2.5 stroke-[2.75]" />
          </span>
        ) : null}
      </div>
      <span
        className={cn(
          'mt-1.5 text-[12px] font-medium',
          selected ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'
        )}
      >
        {label}
      </span>
    </button>
  );
}

/** Quiet single-line input styled consistently for settings rows and sub-fields. */
export function SettingsInput({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return (
    <input
      {...props}
      className={cn(
        'h-8 rounded-md border border-[var(--settings-border)] bg-[var(--settings-card-subtle)] px-2.5 text-[12.5px] text-foreground transition-colors outline-none',
        'placeholder:text-muted-foreground/70 hover:border-foreground/20 focus:border-ring',
        className
      )}
    />
  );
}
