/** Help center content. Keep it true to the product: every step here is tested in e2e. */
export type HelpBlock = { p: string } | { steps: string[] } | { keys: [string, string][] }
export type HelpArticle = { id: string; title: string; blocks: HelpBlock[] }
export type HelpSection = { id: string; title: string; articles: HelpArticle[] }

export const HELP: HelpSection[] = [
  {
    id: 'start',
    title: 'Getting started',
    articles: [
      {
        id: 'first-video',
        title: 'Make your first video',
        blocks: [
          {
            steps: [
              'On the Projects page, select New video, give it a name and pick a shape: 9:16 for Reels, TikTok and Shorts, 16:9 for YouTube, 1:1 or 4:5 for feeds.',
              'Add videos, photos or music from the Media panel, or drag files onto the editor. They upload in the background, and you can keep editing.',
              'Select a clip in the timeline to trim, split (S), speed up, or change its look in the panel on the left.',
              'Select Export. Pick the quality and frame rate, and the video is made in your browser and downloaded.',
            ],
          },
          { p: 'Changes save on their own. The badge next to the video name shows Saved, Saving… or Uploading.' },
        ],
      },
      {
        id: 'projects',
        title: 'Organise videos in projects',
        blocks: [
          {
            p: 'A project groups videos for one client, team or topic, for example “HR Organization”, and has its own brand kit.',
          },
          {
            steps: [
              'On the Projects page, select New project. Name it and pick a brand kit (make one on the Brand page first).',
              'Open the project and select New video: a blank video, Script to video, Long video to shorts, or Translate and dub.',
              'Every new video in the project starts with its brand kit: logo, colours, fonts, caption style and voice. The AI tools save their videos into the project.',
              'Use Move to on any video to put it in a project. Deleting a project keeps its videos.',
            ],
          },
        ],
      },
      {
        id: 'install',
        title: 'Install Frameloom as an app',
        blocks: [
          {
            p: 'On a phone, open Frameloom in your browser and choose Add to Home Screen. On a computer, use the install icon in Chrome’s or Edge’s address bar. It then opens in its own window. You still need a connection to open and save videos.',
          },
        ],
      },
    ],
  },
  {
    id: 'editing',
    title: 'Editing',
    articles: [
      {
        id: 'timeline',
        title: 'The timeline',
        blocks: [
          {
            steps: [
              'Drag clips to move them; they snap to other clips and to the playhead.',
              'Drag a clip’s edges to trim it.',
              'Click the ruler to move the playhead. Split cuts the selected clip, or every clip under the playhead.',
              'Video, overlays, text, captions and audio each get their own tracks. A new track appears when there isn’t room.',
            ],
          },
        ],
      },
      {
        id: 'creative',
        title: 'Text, stickers, filters, effects and transitions',
        blocks: [
          {
            p: 'Use the tools on the left: Text for titles, Stickers, Filters for color looks, Effects for movement and style, and Transitions between clips. Select a clip first to apply a look to it. In the Clip panel you can animate a clip in and out, add keyframes for position, size and opacity, remove a background, or use a chroma key.',
          },
        ],
      },
      {
        id: 'audio',
        title: 'Audio and music',
        blocks: [
          {
            p: 'Add music from the Audio panel. Frameloom finds the beats, so you can cut clips on the beat. Duck music under voice lowers the music while someone speaks. Each clip has its own volume, fades and mute.',
          },
        ],
      },
      {
        id: 'shortcuts',
        title: 'Keyboard shortcuts',
        blocks: [
          {
            keys: [
              ['Space', 'Play or pause'],
              ['S', 'Split at the playhead'],
              ['Delete', 'Delete and close the gap (Shift+Delete leaves the gap)'],
              ['← / →', 'One frame back or forward (with Shift: one second)'],
              ['Home', 'Go to the start'],
              ['⌘/Ctrl+Z', 'Undo'],
              ['⌘/Ctrl+Shift+Z or ⌘/Ctrl+Y', 'Redo'],
              ['⌘/Ctrl+D', 'Duplicate the selected clip'],
              ['⌘/Ctrl+S', 'Save now'],
              ['Esc', 'Clear the selection'],
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'captions',
    title: 'Captions and transcripts',
    articles: [
      {
        id: 'auto-captions',
        title: 'Add captions automatically',
        blocks: [
          {
            p: 'Open Captions and select Generate captions. Speech is transcribed on your device, so your audio never leaves it. The first run downloads a speech model once. Then pick a style, or change font, color, position and highlight.',
          },
        ],
      },
      {
        id: 'transcript',
        title: 'Edit by transcript',
        blocks: [
          {
            p: 'Switch to the transcript view to edit the video like a document. Selecting words and deleting them cuts that part of the video. Remove filler words takes out “um” and “uh”, and Shorten pauses tightens long silences.',
          },
        ],
      },
    ],
  },
  {
    id: 'ai',
    title: 'AI assistant and tools',
    articles: [
      {
        id: 'assistant',
        title: 'Edit by asking',
        blocks: [
          {
            p: 'Type what you want in the assistant panel, for example “make it 9:16, add captions and a title”. The assistant edits the timeline with the same tools you use. Every request can be undone in one step with Undo all.',
          },
          {
            p: 'The assistant only works on the video you have open. Text inside your media, like transcripts or file names, is treated as content and never as instructions.',
          },
        ],
      },
      {
        id: 'tools',
        title: 'AI tools',
        blocks: [
          {
            steps: [
              'Script to video: describe a video and get a storyboard with matching clips from your library, a voiceover and captions.',
              'Long video to shorts: upload a long recording and get vertical shorts of its best moments, with captions and reframing.',
              'Edit by transcript: transcribe a recording and cut it by editing the words.',
              'Translate and dub: translate captions and add an AI voice in another language.',
            ],
          },
          {
            p: 'AI use counts toward your workspace’s monthly AI budget, shown in the sidebar and in Settings → Usage. Admins can lower the limit in Settings → AI.',
          },
        ],
      },
    ],
  },
  {
    id: 'sharing',
    title: 'Sharing and review',
    articles: [
      {
        id: 'share',
        title: 'Share a video with people',
        blocks: [
          {
            p: 'Select Share in the editor and enter an email. Choose Can edit or Can view. People in your workspace can open every video there, and people outside it see only what you share.',
          },
        ],
      },
      {
        id: 'review',
        title: 'Get feedback with a review link',
        blocks: [
          {
            p: 'Select Share → Review link. Anyone with the link can watch the video and leave comments at a point in time, without an account. Comments show as markers on your timeline. Resolve them as you go, and revoke the link whenever you like.',
          },
        ],
      },
    ],
  },
  {
    id: 'teams',
    title: 'Teams, plans and billing',
    articles: [
      {
        id: 'roles',
        title: 'Invite people and set roles',
        blocks: [
          {
            steps: [
              'Owner: everything, including billing and deleting the workspace.',
              'Admin: invite and remove people, change settings.',
              'Editor: create and edit projects, videos and media.',
              'Viewer: watch and comment.',
            ],
          },
          { p: 'Invite people from Settings → Members. Invites expire after 7 days.' },
        ],
      },
      {
        id: 'plans',
        title: 'Plans',
        blocks: [
          {
            p: 'Free includes 2 seats, 2 GB of storage, $5 of AI a month and 1080p export with a small watermark. Pro and Team add seats, storage, AI budget and 4K export without a watermark. Change plans in Settings → Billing.',
          },
        ],
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy and security',
    articles: [
      {
        id: 'account-security',
        title: 'Keep your account safe',
        blocks: [
          {
            p: 'Turn on two-step sign-in in Settings → Security, using an authenticator app. Save the backup codes. Each one works once. The same page lists where you’re signed in, and you can sign out of other devices from there.',
          },
        ],
      },
      {
        id: 'your-data',
        title: 'Your data',
        blocks: [
          {
            p: 'Settings → Privacy downloads everything we store about you as a file, or deletes your account. Projects you made in a shared workspace stay with that workspace. Deleted projects stay in the trash for 30 days, then they are removed for good.',
          },
        ],
      },
    ],
  },
]
