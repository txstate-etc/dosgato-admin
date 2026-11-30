import type { UITemplate } from '@dosgato/templating'
import PageTemplate3Dialog from './PageTemplate3Dialog.svelte'

// its section area renders default HTML standing in for a component with areas, so the render
// template opts in to the "generate" Customize Bar (see dosgato-render test/pages/keyp5.ts)
export const pageTemplate5: UITemplate = {
  templateKey: 'keyp5',
  dialog: PageTemplate3Dialog
}
