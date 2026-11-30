import type { UITemplate } from '@dosgato/templating'
import GenerateSectionDialog from './GenerateSectionDialog.svelte'

export const generateSectionTemplate: UITemplate = {
  templateKey: 'gensection',
  dialog: GenerateSectionDialog,
  randomId: 'id'
}
