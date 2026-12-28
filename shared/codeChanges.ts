/** What `get_code_changes` answers (server/agents/codeChanges.ts): a frame's design against its code baseline, element by
 *  element. Shared with the doop CLI's `apply`, which prints it as a brief. */

export interface PropertyChange {
  property: string
  before?: string
  after?: string
}

export interface ElementChange {
  change: 'changed' | 'added' | 'removed'
  tag: string
  /** where the element is written in the app, `src/Card.tsx:12:5` */
  source?: string
  /** which of the elements sharing that source (a list item rendered by a `.map`), from 1 */
  occurrence?: number
  /** an element with no stamp of its own (a library's markup): the nearest stamped ancestor */
  within?: string
  /** the element's Doop id, when it has one */
  elementId?: string
  /** a selector path in the frame, for reading, not for writing to the code */
  path: string
  /** the element's first words, to recognise it */
  label?: string
  style?: PropertyChange[]
  classes?: { added: string[]; removed: string[] }
  attributes?: PropertyChange[]
  text?: { before: string; after: string }
  /** an added element's markup (cut at 2,000 characters) */
  html?: string
  /** an added element: the element it now follows, or its parent when it comes first */
  after?: string
  parent?: string
}

export interface RuleChange extends PropertyChange {
  selector: string
  /** the at-rules around it, outermost first: `@media (min-width: 768px)` */
  context?: string[]
}

export interface TokenChange {
  name: string
  /** the theme whose value changed; unset for the token's base value */
  theme?: string
  before?: string
  after?: string
}

export interface CodeChanges {
  /** whether the frame carries source stamps; without them `path` and `label` are the only anchors */
  stamped: boolean
  elements: ElementChange[]
  rules: RuleChange[]
  tokens: TokenChange[]
  /** element and rule changes left out past MAX_ELEMENT_CHANGES and MAX_RULE_CHANGES */
  omitted: number
}
