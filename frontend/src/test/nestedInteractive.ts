const INTERACTIVE = 'a[href], button, input, select, textarea, [role="button"], [role="link"], [tabindex]'

/** Interactive elements that sit inside another one (#451); should always be empty. */
export function nestedInteractive(container: ParentNode): Element[] {
  return [...container.querySelectorAll(INTERACTIVE)]
    .filter(el => el.parentElement?.closest(INTERACTIVE) != null)
}
