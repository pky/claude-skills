export type StatusRow = {
  repo: string
  name: string
  text: string
  pr?: string
  inbox?: { key: string; n?: number; pane: string; sequences: number[]; dim: boolean }
}

export type StatusPanel = {
  asks: StatusRow[]
  done: StatusRow[]
  working: StatusRow[]
  reviews: StatusRow[]
  idle: string[]
  warning: string
}

declare module 'claude-code' {
  interface PluginState {
    herdr: { status: StatusPanel }
  }
}
