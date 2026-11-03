import {
  Captions,
  Clapperboard,
  Film,
  Folder,
  Home,
  ImageIcon,
  Languages,
  LayoutTemplate,
  Palette,
  Scissors,
  Sparkles,
  Users,
} from 'lucide-react'

export const workspaceNav = [
  { label: 'Home', to: '/', icon: Home },
  { label: 'Projects', to: '/projects', icon: Film },
  { label: 'Shared with me', to: '/shared', icon: Users },
  { label: 'Library', to: '/library', icon: ImageIcon },
  { label: 'Templates', to: '/templates', icon: LayoutTemplate },
  { label: 'Brand kit', to: '/brand', icon: Palette },
] as const

export const aiToolsNav = [
  { label: 'Script to video', to: '/ai/script', icon: Sparkles, isNew: false },
  { label: 'Long video to shorts', to: '/ai/shorts', icon: Scissors, isNew: false },
  { label: 'Edit by transcript', to: '/ai/transcript', icon: Captions, isNew: false },
  { label: 'Translate and dub', to: '/ai/dub', icon: Languages, isNew: true },
] as const

export const folderIcon = Folder
export const editorIcon = Clapperboard
