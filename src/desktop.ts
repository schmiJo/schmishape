// The page's side of the desktop app, in desktop/. In a browser there's none, and `desktop` is null.

interface Given { id: string; name: string }
type Types = { description: string; accept: Record<string, string[]> }[];
interface Desktop {
  /** Where the Claude Code bridge is on this computer. */
  bridge: string;
  pickOpen: (types: Types) => Promise<Given | null>;
  pickSave: (name: string, types: Types) => Promise<Given | null>;
  read: (id: string) => Promise<Uint8Array<ArrayBuffer>>;
  write: (id: string, data: string | Uint8Array) => Promise<void>;
  document: () => Promise<Given | null>;
  setDocument: (id: string) => Promise<void>;
  /** Light, dark or as the computer is, for the window. A package from before this hasn't got it. */
  theme?: (theme: 'auto' | 'light' | 'dark') => Promise<void>;
  onOpen: (f: (file: Given) => void) => Promise<void>;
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
