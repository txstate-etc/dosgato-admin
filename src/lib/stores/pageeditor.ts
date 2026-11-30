import type { ComponentData, PageData } from '@dosgato/templating'
import { derivedStore, Store } from '@txstate-mws/svelte-store'
import { get, groupby, isBlank, randomid, set, isNotEmpty, sortby } from 'txstate-utils'
import { api, type EnhancedUITemplate, type PageEditorPage, templateRegistry, toast, uiLog } from '$lib'
import type { Feedback } from '@txstate-mws/svelte-forms'
import type { DateTime } from 'luxon'

type Device = 'desktop' | 'tablet' | 'mobile'

interface ISuccess { success: boolean }
export interface IPageEditorStore {
  editors: Record<string, EditorState | undefined>
  active?: string
  clipboardPage?: string
  clipboardPath?: string
  clipboardData?: ComponentData
  clipboardLabel?: string
}

export interface PageEditorVersionPreview {
  version: number
  date: DateTime
  modifiedBy: string
}

export interface EditorState {
  page: PageEditorPage
  modal?: 'edit' | 'create' | 'generate' | 'delete' | 'restore' | 'move' | 'properties' | 'versions' | 'editschedule' | 'viewURL'
  selectedPath?: string
  selectedLabel?: string
  selectedMaxReached?: boolean
  selectedMayDelete?: boolean
  selectedMayEdit?: boolean
  selectedCustomize?: { customized: boolean, generate?: boolean }
  state?: any
  cutAllowed?: boolean
  copyAllowed?: boolean
  pasteAllowed?: boolean
  device?: Device
  previewing?: {
    version: PageEditorVersionPreview
    fromVersion?: PageEditorVersionPreview
  }
  restoreVersion?: number
  editing?: {
    path: string
    data: any
    templateKey: string
  }
  creating?: {
    path: string
    componentEventualPath: string
    data: any
    availableComponents: (EnhancedUITemplate & { useOnPageWithoutRole: boolean })[]
    availableComponentsByCategory: { category: string, templates: (EnhancedUITemplate & { useOnPageWithoutRole: boolean })[] }[]
    templateKey?: string
    disableAddToTop?: boolean
    /**
     * the create came from a generate customize bar: the chosen template is created from
     * minimal data without opening its dialog. Cleared when the API rejects that data for a
     * template that has a dialog, so the dialog opens as it would in the normal add flow.
     */
    generate?: boolean
  }
  scrollY?: number
}

const eventType = 'PageEditor'

class PageEditorStore extends Store<IPageEditorStore> {
  constructor () {
    super({ editors: {} })
  }

  set (v: IPageEditorStore) {
    if (v.active) {
      const editorState = v.editors[v.active]
      if (editorState) {
        // a customized customize bar's path also ends in an index, but customize bars never cut, copy or paste
        const customizeSelected = !!editorState.selectedCustomize
        const editBarSelected = !customizeSelected && editorState.selectedPath && /\.\d+$/.test(editorState.selectedPath)
        editorState.copyAllowed = !!editBarSelected
        editorState.cutAllowed = !!editBarSelected
        editorState.pasteAllowed = !customizeSelected && !!editorState.selectedPath && !this.pasteDisabled(editorState.selectedPath, v)
      }
    }
    super.set(v)
  }

  open (page: PageEditorPage) {
    this.update(v => ({ ...v, editors: { ...v.editors, [page.id]: { ...v.editors[page.id], page } }, active: page.id }))
    uiLog.log({ eventType, action: 'Open', target: page.path, additionalProperties: { id: page.id } })
  }

  free (pageId: string) {
    const pagePath = this.value.editors[pageId]?.page?.path ?? pageId
    uiLog.log({ eventType, action: 'Free', target: pagePath })
    this.update(v => ({ ...v, editors: { ...v.editors, [pageId]: undefined } }))
  }

  /** Convenience function for logging when actions trigger the setting of a modal state that displays a modal. */
  logActionShown (action: string, path?: string, extraInfo?: Record<string, string | undefined>) {
    const active = this.getActiveState()
    const additionalProperties = { ...(active && { id: active.editor.page.id }), ...(path && { path }), ...extraInfo }
    uiLog.log({ eventType, action, target: active?.editor.page.path, ...(isNotEmpty(additionalProperties) && { additionalProperties }) })
  }

  /** Convenience function for logging response information associated with an action implemented by a PageEditorStore api call.
   * - `extraInfo` is a good location to put info needed for the action such as the initial target in cases where the action
   * response ends up acting on a different target. */
  logActionResponse (resp: ISuccess, eventContext: string, path?: string, extraInfo?: Record<string, string | undefined>) {
    const active = this.getActiveState()
    const additionalProperties = { ...(active && { id: active.editor.page.id }), ...(path && { path }), ...extraInfo }
    uiLog.log({
      eventType: `${eventType}-modal-${eventContext}`,
      action: resp.success ? 'Success' : 'Failed',
      target: active?.editor.page.path,
      ...(isNotEmpty(additionalProperties) && { additionalProperties })
    })
  }

  /** Convenience function for getting a reference to the active `EditorState` along with the active pageId.
   * - This is an all-or-nothing return with falsy `undefined | null` checking already handled. If either the
   * active `pageId` or the associated `editor: EditorState` are falsy then `undefined` is returned. */
  private getActiveState () {
    const pageId = this.value.active
    const editor = pageId ? this.value.editors[pageId] : undefined
    return editor ? { pageId: pageId!, editor } : undefined
  }

  validMove (pageData: PageData, from: string, to: string) {
    if (to === from) return false // no dragging onto yourself
    const draggingParentPath = from.split('.').slice(0, -1).join('.')
    if (to === draggingParentPath) return false // no dragging onto your own new bar
    const draggingKey = get<ComponentData>(pageData, from).templateKey
    return this.validCopy(pageData, draggingKey, to)
  }

  validCopy (pageData: PageData, templateKey: string, to: string) {
    const d = get<ComponentData | ComponentData[]>(pageData, to) ?? []
    if (Array.isArray(d)) {
      const parts = to.split('.')
      const cpath = parts.slice(0, -2).join('.')
      const aname = parts[parts.length - 1]
      const tkey = get<ComponentData>(pageData, cpath).templateKey
      return !!templateRegistry.getArea(tkey, aname)?.availableComponents?.has(templateKey)
    } else {
      const parts = to.split('.')
      const cpath = parts.slice(0, -3).join('.')
      const aname = parts[parts.length - 2]
      const tkey = get<ComponentData>(pageData, cpath).templateKey
      return !!templateRegistry.getArea(tkey, aname)?.availableComponents?.has(templateKey)
    }
  }

  pasteDisabled (selectedPath: string, v: IPageEditorStore) {
    const editorState = v.editors[v.active!]
    if (!editorState?.selectedPath) return true
    const targetParentPath = editorState.selectedPath.split('.').slice(0, -1).join('.')
    const targetOnSamePage = v.clipboardPage === v.active
    const targetIsSibling = targetOnSamePage && v.clipboardPath?.split('.').slice(0, -1).join('.') === targetParentPath
    if ((editorState?.selectedMaxReached && !targetIsSibling) || !(v.clipboardData || (v.clipboardPath && targetOnSamePage))) return true
    if (v.active && v.clipboardPath) return !this.validMove(editorState.page.data, v.clipboardPath, selectedPath)
    if (v.clipboardData) return !this.validCopy(editorState.page.data, v.clipboardData.templateKey, selectedPath)
    return true
  }

  allowPasteInArea (path: string, maxReached: boolean, v: IPageEditorStore) {
    const editorState = v.editors[v.active!]
    if (!editorState) return false
    const targetOnSamePage = v.clipboardPage === v.active
    const targetIsSibling = targetOnSamePage && v.clipboardPath?.split('.').slice(0, -1).join('.') === path
    if (maxReached && !targetIsSibling) return false
    if (v.active && v.clipboardPath) return this.validMove(editorState.page.data, v.clipboardPath, path)
    if (v.clipboardData) return this.validCopy(editorState.page.data, v.clipboardData.templateKey, path)
    return false
  }

  /**
   * convenience function to replace the editor state of the active editor
   *
   * also accepts clipboard data for the page editor state (for cross-page pastes), set
   * to null to clear out the clipboard
   */
  updateEditorState (transform: (editorState: EditorState) => EditorState, resetClipboard?: boolean) {
    this.update(v => {
      if (!v.active) return v
      const editorState = v.editors[v.active]
      if (!editorState) return v
      const newEditorState = transform(editorState)
      return set({ ...v, ...(resetClipboard ? { clipboardData: undefined, clipboardLabel: undefined, clipboardPage: undefined, clipboardPath: undefined } : {}) }, `editors["${v.active}"]`, newEditorState)
    })
  }

  /** looks up what the editor may add to the area at `path` and builds the `creating` state for it */
  private async prepareCreating (path: string, disableAddToTop: boolean) {
    const active = this.getActiveState()
    if (!active) return
    const m = path.match(/(.*)\.?areas\.([\w-]+)$/)
    if (!m) return
    const [_, componentPath, area] = Array.from(m)
    const parentData = isBlank(componentPath) ? active.editor.page.data : get<ComponentData>(active.editor.page.data, componentPath)
    const templateKey = parentData.templateKey
    const availableComponents = await api.getAvailableComponents(templateKey, area, active.pageId)
    const availableComponentsByCategory = Object.entries(groupby(availableComponents, 'displayCategory')).map(([category, templates]) => ({ category, templates }))
    const creating: NonNullable<EditorState['creating']> = { path, componentEventualPath: path + '.' + String(parentData.areas?.[area]?.length ?? 0), data: undefined, availableComponents, availableComponentsByCategory, disableAddToTop }
    return { active, creating }
  }

  async addComponentShowModal (path: string, refreshIframe: () => Promise<void>, disableAddToTop: boolean, addToTop?: boolean) {
    const prepared = await this.prepareCreating(path, disableAddToTop)
    if (!prepared) return
    const { active, creating } = prepared
    this.update(v => set(v, `editors["${active.pageId}"]`, { ...active.editor, modal: 'create', editing: undefined, creating }))
    this.logActionShown('Add Component', path)
    if (creating.availableComponents.length === 1) await this.addComponentChooseTemplate(creating.availableComponents[0].templateKey, refreshIframe, !!addToTop)
  }

  /**
   * A generate customize bar was activated: its area's default content stands in for a component
   * that has areas of its own, so we ask the editor to confirm and then create the component
   * without opening its dialog. Continuing uses generateComponentContinue.
   *
   * The lookup happens before the confirmation so that an editor who may not use any of the
   * area's components gets the same "No components to add." modal the normal add flow shows,
   * instead of a confirmation that could not lead anywhere.
   */
  async generateComponentShowModal (path: string) {
    const prepared = await this.prepareCreating(path, true) // the area holds at most one component
    if (!prepared) return
    const { active, creating } = prepared
    const generate = creating.availableComponents.length > 0
    this.update(v => set(v, `editors["${active.pageId}"]`, { ...active.editor, modal: generate ? 'generate' : 'create', editing: undefined, creating: { ...creating, generate } }))
    this.logActionShown(generate ? 'Generate Component' : 'Add Component', path)
  }

  /** the editor confirmed the generate modal */
  async generateComponentContinue (refreshIframe: () => Promise<void>) {
    const creating = this.getActiveState()?.editor.creating
    if (!creating?.generate) return
    // with more than one available component this shows the chooser
    this.updateEditorState(editorState => ({ ...editorState, modal: 'create' }))
    if (creating.availableComponents.length === 1) await this.addComponentChooseTemplate(creating.availableComponents[0].templateKey, refreshIframe, false)
  }

  async addComponentChooseTemplate (templateKey: string, refreshIframe: () => Promise<void>, addToTop: boolean) {
    const def = templateRegistry.getTemplate(templateKey)
    this.updateEditorState(editorState => ({ ...editorState, creating: { ...editorState.creating!, templateKey, data: undefined } }))
    const generate = !!this.getActiveState()?.editor.creating?.generate
    if (def && (def.dialog == null || generate)) {
      const data = def.randomId ? { [def.randomId]: randomid() } : {}
      const resp = await this.addComponentSubmit({ ...data, areas: def.genDefaultContent({ ...data, templateKey }) }, undefined, addToTop)
      if (resp?.success) {
        await refreshIframe()
      } else if (generate) {
        if (def.dialog != null) {
          // the template needs more than minimal data, fall back to its dialog as in the normal
          // add flow, keeping the generated id
          this.updateEditorState(editorState => editorState.creating?.templateKey === templateKey
            ? { ...editorState, creating: { ...editorState.creating, generate: false, data: def.randomId ? data : undefined } }
            : editorState)
        } else {
          toast(resp?.messages[0]?.message ?? `Unable to add ${def.name}.`)
          this.updateEditorState(editorState => ({ ...editorState, modal: undefined, editing: undefined, creating: undefined }))
        }
      }
    }
  }

  async addComponentSubmit (data: any, validateOnly?: boolean, addToTop?: boolean) {
    const active = this.getActiveState()
    if (!active?.editor.creating?.templateKey) return { success: false, messages: [] as Feedback[], data }
    const [page, creating] = [active.editor.page, active.editor.creating]
    const def = templateRegistry.getTemplate(creating.templateKey!)
    const resp = await api.createComponent(active.pageId, page.version.version, page.data, creating.path, { ...data, templateKey: creating.templateKey, areas: def?.genDefaultContent({ ...data, templateKey: creating.templateKey }) }, { validateOnly, addToTop })
    if (!validateOnly) {
      this.logActionResponse(resp, 'addComponent', creating.componentEventualPath, { templateKey: def?.templateKey, name: def?.name })
      if (resp.success) {
        this.updateEditorState(editorState => ({ ...editorState, page: resp.page, modal: undefined, editing: undefined, creating: undefined, clipboardPath: undefined }), true)
      }
    }
    return resp
  }

  editComponentShowModal (path: string) {
    this.logActionShown('Edit Component', path)
    this.updateEditorState(editorState => {
      const data = get<ComponentData>(editorState.page.data, path)
      return { ...editorState, modal: 'edit', editing: { path, data, templateKey: data.templateKey }, creating: undefined }
    })
  }

  async editComponentSubmit (data: any, validateOnly?: boolean) {
    const active = this.getActiveState()
    if (!active?.editor.editing) return { success: false, messages: [] as Feedback[], data }
    const [page, editing] = [active.editor.page, active.editor.editing]
    const resp = await api.editComponent(active.pageId, page.version.version, page.data, editing.path, data, { validateOnly })
    if (!validateOnly) {
      this.logActionResponse(resp, 'editComponent', editing.path, { templateKey: editing.templateKey, name: active.editor.selectedLabel })
      if (resp.success) {
        this.updateEditorState(editorState => ({ ...editorState, page: resp.page, modal: undefined, editing: undefined, creating: undefined, clipboardPath: undefined }), true)
      }
    }
    return resp
  }

  removeComponentShowModal (path: string) {
    this.logActionShown('Remove Component', path)
    this.updateEditorState(editorState => {
      const data = get<ComponentData>(editorState.page.data, path)
      return { ...editorState, modal: 'delete', editing: { path, data, templateKey: data.templateKey }, creating: undefined }
    })
  }

  /**
   * Restore Default removes the component that customized an area, so the area's default
   * content shows again. Submitting uses removeComponentSubmit.
   */
  restoreDefaultShowModal (path: string) {
    this.logActionShown('Restore Default', path)
    this.updateEditorState(editorState => {
      const data = get<ComponentData>(editorState.page.data, path)
      return { ...editorState, modal: 'restore', editing: { path, data, templateKey: data.templateKey }, creating: undefined }
    })
  }

  /** submits both the delete modal and the restore default modal */
  async removeComponentSubmit () {
    const active = this.getActiveState()
    if (!active?.editor.editing) return
    const [page, editing] = [active.editor.page, active.editor.editing]
    const resp = await api.removeComponent(active.pageId, page.version.version, page.data, editing.path)
    this.logActionResponse(resp, active.editor.modal === 'restore' ? 'restoreDefault' : 'removeComponent', editing.path, { templateKey: editing.templateKey, name: active.editor.selectedLabel })
    if (resp.success) {
      this.updateEditorState(editorState => ({ ...editorState, page: resp.page, modal: undefined, editing: undefined, creating: undefined, clipboardPath: undefined }), true)
    } else {
      this.cancelModal()
    }
    return resp
  }

  editPropertiesShowModal () {
    this.updateEditorState(editorState => ({ ...editorState, modal: 'properties', editing: { path: '', data: editorState.page.data, templateKey: editorState.page.data.templateKey }, creating: undefined }))
    this.logActionShown('Edit Properties')
  }

  scheduleShowDialog () {
    this.updateEditorState(editorState => ({ ...editorState, modal: 'editschedule' }))
    this.logActionShown('Edit Schedule')
  }

  async editPropertiesSubmit (data: any, validateOnly?: boolean) {
    const active = this.getActiveState()
    if (!active?.editor.editing) return
    const resp = await api.editPageProperties(active.pageId, active.editor.page.version.version, data, { validateOnly })
    if (!validateOnly) {
      this.logActionResponse(resp, 'editProperties')
      if (resp.success) {
        this.updateEditorState(editorState => ({ ...editorState, page: resp.page, modal: undefined, editing: undefined, creating: undefined }))
      }
    }
    return resp
  }

  versionsShowModal () {
    this.logActionShown('Show Versions')
    this.updateEditorState(editorState => ({ ...editorState, modal: 'versions' }))
  }

  viewURLShowModal () {
    this.logActionShown('View URL')
    this.updateEditorState(editorState => ({ ...editorState, modal: 'viewURL' }))
  }

  async moveComponent (from: string, to: string) {
    const active = this.getActiveState()
    if (!active) return
    const resp = await api.moveComponent(active.pageId, active.editor.page.version.version, active.editor.page.data, from, to)
    const isDrop = !this.value.clipboardPath
    const component = isDrop ? active.editor.selectedLabel : this.value.clipboardLabel
    this.logActionResponse(resp, 'moveComponent', to, { from, name: component, type: isDrop ? 'Drop' : 'Paste' })
    if (resp.success) {
      this.updateEditorState(editorState => ({ ...editorState, page: resp.page }), true)
    }
  }

  cancelModal () {
    const active = this.getActiveState()
    uiLog.log({
      eventType: `${eventType}-modal-${active?.editor.modal ?? 'undefined'}`,
      action: 'Cancel',
      target: active?.editor.page.path,
      ...(active && { additionalProperties: { id: active.editor.page.id } })
    })
    this.updateEditorState(editorState => ({ ...editorState, modal: undefined, editing: undefined, creating: undefined }))
  }

  select (path?: string, label?: string, maxreached?: boolean, mayDelete?: boolean, mayEdit?: boolean, customize?: { customized: boolean, generate?: boolean }) {
    // TODO: Determine if we want to log every component select.
    this.updateEditorState(editorState => ({ ...editorState, selectedPath: path, selectedLabel: label, selectedMaxReached: !!maxreached, selectedMayDelete: !!mayDelete, selectedMayEdit: !!mayEdit, selectedCustomize: path ? customize : undefined }))
  }

  cutComponent (path?: string) {
    if (!path || !this.value.editors[this.value.active!]?.cutAllowed) return
    this.update(v => ({ ...v, clipboardData: undefined, clipboardLabel: v.editors[v.active!]!.selectedLabel, clipboardPath: path, clipboardPage: v.active }))
    toast(`${this.value.clipboardLabel ?? 'Component'} cut initiated. Paste somewhere to complete the move.`, 'success')
    const active = this.getActiveState()
    this.logActionShown('Component Cut Initiated', path, active ? { name: active.editor.selectedLabel } : {})
  }

  copyComponent (path?: string) {
    if (!path || !this.value.editors[this.value.active!]?.copyAllowed) return
    this.update(v => ({ ...v, clipboardData: get(v.editors[v.active!]!.page.data, path), clipboardLabel: v.editors[v.active!]!.selectedLabel, clipboardPath: undefined, clipboardPage: v.active }))
    toast(`${this.value.clipboardLabel ?? 'Component'} copied.`, 'success')
    const active = this.getActiveState()
    this.logActionShown('Component Copied', path, active ? { name: active.editor.selectedLabel } : {})
  }

  clearClipboard () {
    this.updateEditorState(es => es, true)
    this.logActionShown('Clipboard Cleared')
  }

  async pasteComponent (path?: string) {
    const editorState = this.value.editors[this.value.active!]
    if (!path || !editorState?.pasteAllowed) return
    if (this.value.clipboardPath) { // move
      if (this.value.active === this.value.clipboardPage) await this.moveComponent(this.value.clipboardPath, path)
    } else if (this.value.clipboardData) { // copy
      // copy, potentially from another page
      const resp = await api.insertComponent(editorState.page.id, editorState.page.version.version, editorState.page.data, path, this.value.clipboardData)
      this.logActionResponse(resp, 'pasteComponent', path, editorState ? { name: this.value.clipboardLabel } : {})
      if (resp.success) {
        this.updateEditorState(editorState => ({ ...editorState, page: resp.page, modal: undefined, editing: undefined, creating: undefined }), true)
      }
    }
  }

  saveState (state: any) {
    // TODO: Determine if we want to log saveState.
    this.updateEditorState(es => ({ ...es, state }))
  }

  compareVersions (from: PageEditorVersionPreview, to: PageEditorVersionPreview) {
    this.updateEditorState(es => ({ ...es, previewing: { version: to, fromVersion: from } }))
    this.logActionShown('Compare Versions')
  }

  previewVersion (version: PageEditorVersionPreview) {
    this.updateEditorState(es => ({ ...es, previewing: { version } }))
    this.logActionShown('Preview Version - Started')
  }

  setPreviewMode (mode: Device) {
    this.updateEditorState(es => ({ ...es, device: mode }))
    this.logActionShown(`Preview Mode - ${mode}`)
  }

  initRestore (version: number) {
    this.updateEditorState(es => ({ ...es, restoreVersion: version }))
    this.logActionShown('Version Restore - Started')
  }

  cancelRestore () {
    this.updateEditorState(es => ({ ...es, restoreVersion: undefined }))
    this.logActionShown('Version Restore - Cancelled')
  }

  async restoreVersion () {
    const editorState = this.value.editors[this.value.active!]
    if (!editorState?.page) return
    const version = editorState.restoreVersion
    if (version == null) return
    const resp = await api.restorePage(editorState.page.id, version)
    this.logActionResponse(resp, 'restoreVersion', undefined, { id: editorState.page.id, version: version.toLocaleString() })
    if (resp.success) {
      this.updateEditorState(es => ({ ...es, page: resp.page, previewing: undefined, restoreVersion: undefined }))
    }
  }

  async publish () {
    const editorState = this.value.editors[this.value.active!]
    if (!editorState?.page) return
    const resp = await api.publishPages([editorState.page.id], false)
    if (!resp.success) toast(resp.messages[0]?.message ?? 'Unable to publish page.')
    if (resp.success) {
      toast('Published page successfully.', 'success')
      const page = (await api.getEditorPage(editorState.page.id))!
      this.updateEditorState(es => ({ ...es, page }))
      return page
    }
  }

  cancelPreview () {
    this.updateEditorState(es => ({ ...es, previewing: undefined }))
    this.logActionShown('Preview Version - Cancelled')
  }
}

export const pageEditorStore = new PageEditorStore()

// hacked these together to never be undefined, only to be used on the page detail page
export const editorStore = derivedStore(pageEditorStore, s => (s.active ? s.editors[s.active] : undefined)!)
export const pageStore = derivedStore(editorStore, 'page')
export const actionsStore = derivedStore(pageEditorStore, v => ({ clipboardData: v.clipboardData, clipboardPath: v.active === v.clipboardPage ? v.clipboardPath : undefined, clipboardPage: v.clipboardPage, clipboardLabel: v.clipboardLabel, selectedPath: v.editors[v.active!]?.selectedPath, clipboardActive: !!v.clipboardData || (!!v.clipboardPath && v.clipboardPage === v.active) }))
