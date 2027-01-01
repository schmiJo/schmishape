// The page's side of the desktop app, in desktop/. In a browser there's none, and `desktop` is null.

interface Given { id: string; name: string }
type Types = { description: string; accept: Record<string, string[]> }[];
interface Desktop {
  /** Where the Claude Code bridge is on this computer. */
  bridge: string;
  /** Which of the app's windows this is, whether others were open when it started, and ways to more. See public/window.js. */
  window?: number;
  beside?: boolean;
  /** Set in a window Claude Code opened, which connects to it by itself. A package from before 2027-01-02 hasn't got it. */
  claude?: { window: string; port: number } | null;
  newWindow?: () => Promise<void>;
  /** Opens a file in a window of its own, or goes to the one that has it. False if it's to open here, in an empty one. */
  openWindow?: (id: string, empty: boolean) => Promise<boolean>;
  pickOpen: (types: Types) => Promise<Given | null>;
  pickSave: (name: string, types: Types) => Promise<Given | null>;
  read: (id: string) => Promise<Uint8Array<ArrayBuffer>>;
  write: (id: string, data: string | Uint8Array) => Promise<void>;
  document: () => Promise<Given | null>;
  setDocument: (id: string) => Promise<void>;
  /** Light, dark or as the computer is, for the window. A package from before this hasn't got it. */
  theme?: (theme: 'auto' | 'light' | 'dark') => Promise<void>;
  /** Has a port to a native kernel sent to the page, as a message with this key. A package from before 2026-12-26 hasn't got it. */
  kernel?: (key: string) => Promise<void>;
  onOpen: (f: (file: Given) => void) => Promise<void>;
  // The file saves by itself, and is watched. A package from before 2026-12-27 hasn't got these.
  /** The document's file: whether it isn't as it was when last read or written here, and whether that's known. */
  fileState?: () => Promise<{ name: string; folder?: string; changed: boolean; known: boolean } | null>;
  fileRead?: () => Promise<{ name: string; text: string; stamp: string }>;
  /** Says that what was read, as of this stamp, is what the window has now. */
  fileTook?: (stamp: string) => Promise<void>;
  fileWrite?: (text: string) => Promise<'saved' | 'changed'>;
  /** Gives a document that has no file one in the person's Documents. */
  fileMake?: (name: string) => Promise<void>;
  /** Renames a file made so, and does nothing to any other. */
  fileName?: (name: string) => Promise<void>;
  onFileChanged?: (f: () => void) => void;
  /** Brings what's asked for from Onshape. A package from before 2026-12-30 hasn't got it. */
  onshape?: Onshape;
  // The list of documents. A package from before 2026-12-26 hasn't got these.
  /** The documents used with the app, and those in the folders added to it, which can be read by their ids. */
  documents?: () => Promise<Listing>;
  /** Asks for a folder to look in, beginning at the person's documents. False if none was chosen. */
  addFolder?: () => Promise<boolean>;
  removeFolder?: (id: string) => Promise<void>;
  showInFolder?: (id: string) => Promise<void>;
  /** Says that one from the list is being opened, and so may be saved into from now on. */
  opened?: (id: string) => Promise<void>;
}
/**
 * What can be asked of Onshape: a document's tabs or the folders they're in, a Part Studio's features or finished shapes, a Variable Studio's
 * variables, or an assembly's parts and mates.
 */
export interface OnshapeWhat { kind: 'tabs' | 'folders' | 'features' | 'shapes' | 'variables' | 'assembly'; host: string; did: string; wvm: string; wvmid: string; eid?: string }
export interface OnshapeState {
  /** Where the keys are: kept encrypted, only here while the app is open, or nowhere. */
  stored: 'kept' | 'open' | null;
  /** Whether this computer has a keyring to encrypt them with. */
  safe: boolean;
  today: number;
  year: number;
  limit: number;
  /** How many more requests of the last kind Onshape takes for now, if it said so. */
  left: number | null;
}
type Said<T> = Promise<{ is: T; error?: undefined } | { error: string }>;
interface Onshape {
  state: () => Said<OnshapeState>;
  /** When each was fetched, or null for one that isn't saved. */
  when: (whats: OnshapeWhat[]) => Said<(number | null)[]>;
  /** `saved` never sends anything, `fetch` only what isn't saved, and `again` always. Each is one request at most. */
  get: (what: OnshapeWhat, how: 'saved' | 'fetch' | 'again') => Said<{ when: number; text: string } | null>;
  keep: (access: string, secret: string) => Said<void>;
  forget: () => Said<void>;
  limit: (n: number) => Said<void>;
}
export interface Listing {
  /** Each by its path, with ~ for the person's own folder. */
  folders: { id: string; path: string; gone: boolean }[];
  files: { id: string; name: string; folder: string; size: number; modified: number; open: boolean }[];
  /** There was more than is looked through. */
  cut: boolean;
}
export const desktop: Desktop | null = (window as any).schmishapeDesktop ?? null;

/** A file of the desktop app, used as the browser's own file handles are. */
export interface DesktopHandle {
  id: string;
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{ write: (data: string | Blob) => Promise<void>; close: () => Promise<void> }>;
}
export const desktopHandle = ({ id, name }: Given): DesktopHandle => ({
  id,
  name,
  getFile: async () => new File([await desktop!.read(id)], name),
  createWritable: async () => ({
    write: async (data) => desktop!.write(id, typeof data === 'string' ? data : new Uint8Array(await data.arrayBuffer())),
    close: async () => {},
  }),
});

const cancelled = () => new DOMException('Cancelled', 'AbortError');
/** The same two pickers browsers have, from the desktop app or the browser, or undefined where there's neither. */
export const openPicker = (): ((o: { types: Types }) => Promise<any[]>) | undefined => desktop
  ? async ({ types }) => {
      const f = await desktop.pickOpen(types);
      if (!f) throw cancelled();
      return [desktopHandle(f)];
    }
  : (window as any).showOpenFilePicker?.bind(window);
export const savePicker = (): ((o: { suggestedName: string; types: Types }) => Promise<any>) | undefined => desktop
  ? async ({ suggestedName, types }) => {
      const f = await desktop.pickSave(suggestedName, types);
      if (!f) throw cancelled();
      return desktopHandle(f);
    }
  : (window as any).showSaveFilePicker?.bind(window);
