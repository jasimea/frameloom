import { useEditor } from '../context'

export function TextPanel() {
  const ed = useEditor()
  return (
    <div className="flex flex-col gap-4 p-4">
      <h2 className="text-base font-semibold">Text</h2>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => ed.addText('heading')}
          className="flex h-12 items-center rounded-lg border bg-muted px-3.5 text-xl font-bold hover:bg-accent"
        >
          Add a heading
        </button>
        <button
          type="button"
          onClick={() => ed.addText('subheading')}
          className="flex h-10 items-center rounded-lg border bg-muted px-3.5 text-[15px] font-semibold hover:bg-accent"
        >
          Add a subheading
        </button>
        <button
          type="button"
          onClick={() => ed.addText('body')}
          className="flex h-9 items-center rounded-lg border bg-muted px-3.5 text-[13px] text-sidebar-foreground hover:bg-accent"
        >
          Add body text
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Text is added at the playhead. Select it on the timeline to edit words, size and colors.
      </p>
    </div>
  )
}
