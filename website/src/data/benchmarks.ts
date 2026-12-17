/**
 * Single source of truth for all measured Keel numbers and reference Electron/Orca estimates.
 *
 * Source measurements come from `docs/BENCHMARKS.md` (Windows 11 Release LTO + mimalloc):
 * - Idle Rust engine RSS (0 terminals): 11.53 MiB (12,087,296 B) [directly measured]
 * - 4 active terminals Rust engine RSS: 17.41 MiB (18,259,968 B) [directly measured]
 * - 8 terminals Rust engine soak RSS: 17.65 MiB [directly measured]
 * - Per hidden terminal delta: 60.0 KiB engine / 192 KiB desktop host [directly measured]
 * - 12 terminals (4 active + 8 hidden): 17.88 MiB engine / 46.73 MiB host [calculated from measured baseline]
 */

export type MemoryProfileId = 'idle' | 't4' | 't8' | 't12'

export type MemoryProfile = {
  id: MemoryProfileId
  label: string
  terminals: number
  engineMib: number
  hostMib: number
  electronMinMib: number
  electronTypicalMib: number
  electronMaxMib: number
  maxMultiplier: number
  keelProvenance: 'measured' | 'calculated'
  note: string
}

export const BENCHMARK_NUMBERS = {
  coldBootMs: 80,
  orcaBootMs: 6000,
  bootSpeedup: 75,
  echoP50Ms: 0.9,
  echoPreM7Ms: 15.85,
  echoSpeedup: '17.6x',
  engineIdleMib: 11.53,
  engine4TermsMib: 17.41,
  engine8TermsMib: 17.65,
  engine12TermsMib: 17.88,
  hostIdleMib: 44.38,
  host4TermsMib: 45.23,
  host8TermsMib: 45.98,
  host12TermsMib: 46.73,
  hiddenEngineKib: 60.0,
  hiddenHostKib: 192,
  installerMib: 4.07,
  appBinaryMib: 11.54,
  cliBinaryMib: 1.05,
} as const

export const MEMORY_PROFILES: Record<MemoryProfileId, MemoryProfile> = {
  idle: {
    id: 'idle',
    label: 'Idle',
    terminals: 0,
    engineMib: BENCHMARK_NUMBERS.engineIdleMib,
    hostMib: BENCHMARK_NUMBERS.hostIdleMib,
    electronMinMib: 180,
    electronTypicalMib: 230,
    electronMaxMib: 280,
    maxMultiplier: Math.round(280 / BENCHMARK_NUMBERS.engineIdleMib),
    keelProvenance: 'measured',
    note: 'Idle Rust core with no open terminals.',
  },
  t4: {
    id: 't4',
    label: '4',
    terminals: 4,
    engineMib: BENCHMARK_NUMBERS.engine4TermsMib,
    hostMib: BENCHMARK_NUMBERS.host4TermsMib,
    electronMinMib: 240,
    electronTypicalMib: 330,
    electronMaxMib: 440,
    maxMultiplier: Math.round(440 / BENCHMARK_NUMBERS.engine4TermsMib),
    keelProvenance: 'measured',
    note: '4 active ConPTY terminals.',
  },
  t8: {
    id: 't8',
    label: '8',
    terminals: 8,
    engineMib: BENCHMARK_NUMBERS.engine8TermsMib,
    hostMib: BENCHMARK_NUMBERS.host8TermsMib,
    electronMinMib: 300,
    electronTypicalMib: 430,
    electronMaxMib: 600,
    maxMultiplier: Math.round(600 / BENCHMARK_NUMBERS.engine8TermsMib),
    keelProvenance: 'measured',
    note: '8 concurrent terminals across worktrees.',
  },
  t12: {
    id: 't12',
    label: '12 terminals',
    terminals: 12,
    engineMib: BENCHMARK_NUMBERS.engine12TermsMib,
    hostMib: BENCHMARK_NUMBERS.host12TermsMib,
    electronMinMib: 360,
    electronTypicalMib: 530,
    electronMaxMib: 760,
    maxMultiplier: Math.floor(760 / BENCHMARK_NUMBERS.engine12TermsMib),
    keelProvenance: 'calculated',
    note: 'Keel uses up to 42x less than Electron.',
  },
}

export const MEMORY_PROFILE_ORDER: MemoryProfileId[] = ['idle', 't4', 't8', 't12']
