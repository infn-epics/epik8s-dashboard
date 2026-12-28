/**
 * The app's one icon set, by meaning: <Icon name="delete" />. Icons are decoration for
 * screen readers; a button that shows only an icon needs an aria-label or a title.
 */
import {
  Aperture, Archive, Battery, Bell, BookOpen, Brain, Camera, ChartColumn, ChartLine, Check, Circle, CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleX,
  ClipboardList, Cloud, Container, Download, Ear, Eye, EyeOff, FileCode, FileText, Folder, FolderOpen, GitBranch, Globe, Headphones, Home, Image, KeyRound,
  Lightbulb, Link, Lock, LockOpen, LogOut, Magnet, Map, Megaphone, Menu, MessageSquare, Mic, Microscope, Monitor, NotebookPen, Package, Palette, Paperclip, Pencil, Plug,
  Puzzle, Radio, RefreshCw, Repeat, Rocket, RotateCw, Ruler, Save, Scale, ScrollText, Search, Settings, Shield, SlidersHorizontal, SlidersVertical, Snowflake, Sparkles,
  SquareFunction, SquareTerminal, Tag, Terminal, Thermometer, Ticket, Trash2, TriangleAlert, Upload, Volume2, Wind, Wrench, X, Zap,
} from 'lucide-react';

const ICONS = {
  archive: Archive, attach: Paperclip, battery: Battery, bell: Bell, book: BookOpen, brain: Brain, camera: Camera, chart: ChartColumn, chat: MessageSquare,
  check: Check, close: X, cloud: Cloud, cluster: Container, code: FileCode, console: SquareTerminal, controls: SlidersHorizontal, cooling: Snowflake,
  delete: Trash2, deploy: Rocket, download: Download, edit: Pencil, error: CircleX, file: FileText, folder: Folder, 'folder-open': FolderOpen, git: GitBranch,
  headphones: Headphones, help: CircleHelp, hide: EyeOff, home: Home, image: Image, input: CircleDot, key: KeyRound, link: Link, list: ClipboardList,
  listening: Ear, lock: Lock, log: ScrollText, logout: LogOut, magnet: Magnet, map: Map, megaphone: Megaphone, menu: Menu, mic: Mic, monitor: Monitor, sparkles: Sparkles,
  new: Sparkles, note: NotebookPen, package: Package, palette: Palette, plug: Plug, puzzle: Puzzle, refresh: RefreshCw, repeat: Repeat, restart: RotateCw,
  ruler: Ruler, save: Save, scale: Scale, science: Microscope, search: Search, settings: Settings, show: Eye, signal: Radio, slider: SlidersVertical,
  snapshot: Aperture, speaker: Volume2, success: CircleCheck, tag: Tag, terminal: Terminal, thermometer: Thermometer, ticket: Ticket, trend: ChartLine,
  unlock: LockOpen, upload: Upload, vacuum: Wind, warning: TriangleAlert, web: Globe, wrench: Wrench, zap: Zap,
  // Device and widget kinds, named by registry.js, iocTemplates.js and softiocApi.js.
  function: SquareFunction, led: Lightbulb, shield: Shield,
  // State: a shape each, so that colour is not the only sign.
  on: CircleCheck, off: CircleX, idle: CircleDashed,
};

export default function Icon({ name, size = '1.15em', className = '' }) {
  // An emoji set in a beamline's own configuration is shown as it is.
  if (name && !Object.hasOwn(ICONS, name) && /[^\x20-\x7e]/.test(name)) return <span aria-hidden="true">{name}</span>;
  const Shape = ICONS[name] || Circle;
  return <Shape size={size} className={`icon icon--${name} ${className}`.trim()} aria-hidden="true" focusable="false" />;
}
