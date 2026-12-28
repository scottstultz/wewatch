interface ViewOnlyNoteProps {
  /** True where the page has a list picker, so the note can point to it. */
  canSwitch?: boolean
}

/** Tells a viewer why a page has no add or status controls (#449). */
function ViewOnlyNote({ canSwitch }: ViewOnlyNoteProps) {
  return (
    <p className="view-only-note">
      You can only view this list.{canSwitch && ' Choose another list to add titles.'}
    </p>
  )
}

export default ViewOnlyNote
