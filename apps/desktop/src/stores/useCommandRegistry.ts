import { create } from "zustand";

export interface DeskCommand {
  id: string;
  label: string;
  keywords?: string;
  group?: string;
  run: () => void;
}

export interface DeskSessionShortcut {
  id: string;
  title: string;
  open: () => void;
}

interface CommandRegistryState {
  deskCommands: DeskCommand[];
  deskSessions: DeskSessionShortcut[];
  setDeskContext: (commands: DeskCommand[], sessions: DeskSessionShortcut[]) => void;
  clearDeskContext: () => void;
}

export const useCommandRegistry = create<CommandRegistryState>((set) => ({
  deskCommands: [],
  deskSessions: [],
  setDeskContext: (deskCommands, deskSessions) => set({ deskCommands, deskSessions }),
  clearDeskContext: () => set({ deskCommands: [], deskSessions: [] }),
}));
