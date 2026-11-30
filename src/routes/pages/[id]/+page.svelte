<script lang="ts">
  import { beforeNavigate, goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { Checkbox, Dialog, FormDialog, Icon, Tab, Tabs } from '@dosgato/dialog'
  import type { UITemplate } from '@dosgato/templating'
  import clipboardFill from '@iconify-icons/ph/clipboard-fill'
  import clipboardText from '@iconify-icons/ph/clipboard-text'
  import copyIcon from '@iconify-icons/ph/copy'
  import copySimple from '@iconify-icons/ph/copy-simple'
  import eraser from '@iconify-icons/ph/eraser'
  import eye from '@iconify-icons/ph/eye'
  import fileX from '@iconify-icons/ph/file-x'
  import alarmFill from '@iconify-icons/ph/alarm-fill'
  import historyIcon from '@iconify-icons/mdi/history'
  import pencilIcon from '@iconify-icons/mdi/pencil'
  import plusIcon from '@iconify-icons/mdi/plus'
  import publishIcon from '@iconify-icons/mdi/publish'
  import scissors from '@iconify-icons/ph/scissors'
  import trash from '@iconify-icons/ph/trash'
  import { DateTime } from 'luxon'
  import { onMount, setContext } from 'svelte'
  import { get, isNotNull, keyby, printIf, titleCase } from 'txstate-utils'
  import { ActionPanel, actionsStore, editorStore, environmentConfig, pageStore, pageEditorStore, type ActionPanelAction, templateRegistry, schemaVersion, ChooserClient, DataChooserClient, type ActionPanelGroup, api, VersionHistory, TagClientByLink, toast } from '$lib'
  import { statusIcon } from './helpers'
  import SchedulePublishDialog from '../SchedulePublishDialog.svelte'
  import VersionView from './VersionView.svelte'
  import type { PageData } from './$types'

  export let data: PageData
  $: ({ page, loaded } = data)
  $: pageEditorStore.open(page)
  // derive the page template from the live editor store rather than the load-time `data` prop, so it
  // stays correct when the page's templateKey changes (e.g. restoring a version that used a different template)
  $: pagetemplate = templateRegistry.getTemplate($editorStore.page.data.templateKey) ?? data.pagetemplate
  $: chooserClient = new ChooserClient(page.pagetree.id)
  const dataChooserClient = new DataChooserClient()
  $: tagClient = new TagClientByLink(page.pagetree.id)
  let iframe: HTMLIFrameElement
  let panelelement: HTMLElement
  $: editable = $editorStore.page.permissions.update

  function getActions (selectedPath?: string, ..._: any[]): (ActionPanelAction | ActionPanelGroup)[] {
    const previewGroup: ActionPanelGroup = {
      id: 'previewgroup',
      actions: [
        { label: 'Preview', icon: eye, onClick: () => { navigating = true; pageEditorStore.previewVersion({ version: $pageStore.version.version, date: DateTime.fromISO($pageStore.version.date), modifiedBy: $pageStore.version.user.name }) } },
        { label: 'Preview in new window', icon: copySimple, onClick: () => { window.open(resolve(`/preview?url=${encodeURIComponent(`${environmentConfig.renderBase}/.preview/latest${$editorStore.page.path}.html`)}`), '_blank') } },
        { label: 'Show Difference From Public', icon: historyIcon, onClick: () => pageEditorStore.compareVersions({ version: $pageStore.versions[0].version, date: DateTime.fromISO($pageStore.versions[0].date), modifiedBy: $pageStore.versions[0].user.name }, { version: $pageStore.version.version, date: DateTime.fromISO($pageStore.version.date), modifiedBy: $pageStore.version.user.name }), disabled: !$pageStore.published || !$pageStore.hasUnpublishedChanges }
      ]
    }

    if ($editorStore.previewing) {
      // preview mode
      return [
        { label: 'Cancel Preview', icon: pencilIcon, onClick: () => { navigating = true; pageEditorStore.cancelPreview() } },
        { label: 'Publish Page', icon: publishIcon, disabled: !$editorStore.page.permissions.publish, onClick: async () => await pageEditorStore.publish() },
        { label: 'Schedule Publish', icon: alarmFill, disabled: !$editorStore.page.permissions.schedulePublish && !$editorStore.page.permissions.scheduleUnpublish, onClick: () => { pageEditorStore.scheduleShowDialog() } }
      ]
    } else if (!selectedPath) {
      // editing mode, nothing selected
      const editGroup: ActionPanelGroup = {
        id: 'editinggroup',
        actions: [
          { label: 'Edit Page Properties', disabled: !editable, icon: pencilIcon, onClick: () => pageEditorStore.editPropertiesShowModal() },
          { label: 'Show Versions', icon: historyIcon, onClick: () => pageEditorStore.versionsShowModal(), disabled: $pageStore.version.version === 0 },
          ...($pageStore.hasSchedules ? [{ label: 'Schedule Publish', icon: alarmFill, onClick: () => pageEditorStore.scheduleShowDialog() }] : [])
        ]
      }
      return [previewGroup, editGroup]
    } else if ($editorStore.selectedCustomize) {
      // editing mode, customize bar selected; it can't be deleted, moved, cut, copied or pasted into
      if (!$editorStore.selectedCustomize.customized) {
        // a generate bar asks for confirmation and then creates the component without its dialog
        if ($editorStore.selectedCustomize.generate) {
          return [previewGroup,
            { label: 'Customize', icon: plusIcon, onClick: () => { void pageEditorStore.generateComponentShowModal(selectedPath) } }
          ]
        }
        return [previewGroup,
          { label: 'Customize', icon: pencilIcon, onClick: () => { void pageEditorStore.addComponentShowModal(selectedPath, refreshIframe, true) } }
        ]
      }
      return [previewGroup,
        { label: 'Edit', icon: pencilIcon, disabled: !$editorStore.selectedMayEdit, onClick: () => pageEditorStore.editComponentShowModal(selectedPath) },
        { label: 'Restore Default', icon: eraser, onClick: () => pageEditorStore.restoreDefaultShowModal(selectedPath) }
      ]
    } else if (/\.\d+$/.test(selectedPath)) {
      // editing mode, edit bar selected
      return [previewGroup,
        { label: 'Edit', icon: pencilIcon, disabled: !$editorStore.selectedMayEdit, onClick: () => pageEditorStore.editComponentShowModal(selectedPath) },
        { label: 'Delete', icon: trash, disabled: !$editorStore.selectedMayDelete, onClick: () => pageEditorStore.removeComponentShowModal(selectedPath) },
        ...($actionsStore.clipboardActive
          ? [
            { label: `Cancel ${$actionsStore.clipboardPath ? 'Cut' : 'Copy'}`, icon: fileX, onClick: () => { pageEditorStore.clearClipboard(); iframe.contentWindow?.postMessage({ action: 'cancelcopy' }, '*') } }
          ]
          : [
            { label: 'Cut', icon: scissors, disabled: !$editorStore.selectedMayDelete, onClick: () => handleCopyAndCut(true) },
            { label: 'Copy', icon: copyIcon, onClick: () => handleCopyAndCut(false) }
          ]),
        { label: `Paste${printIf($actionsStore.clipboardPath ?? $actionsStore.clipboardData, ` (${$actionsStore.clipboardLabel})`)}`, icon: clipboardText, disabled: !$editorStore.pasteAllowed, onClick: async () => await pageEditorStore.pasteComponent(selectedPath).then(refreshIframe) }
      ]
    } else {
      // new bar selected
      const actions: ActionPanelAction[] = []
      if ($actionsStore.clipboardActive) actions.push({ label: `Cancel ${$actionsStore.clipboardPath ? 'Cut' : 'Copy'}`, onClick: () => pageEditorStore.clearClipboard() })
      actions.push({ label: `Paste${printIf($actionsStore.clipboardPath ?? $actionsStore.clipboardData, ` (${$actionsStore.clipboardLabel})`)}`, icon: clipboardText, disabled: !$editorStore.pasteAllowed, onClick: async () => await pageEditorStore.pasteComponent(selectedPath).then(refreshIframe) })
      return actions
    }
  }

  function onMessage (message: { action: string, path: string, allpaths?: string[], from?: string, to?: string, scrollTop?: number, pageId?: string, label?: string, maxreached?: boolean, state?: any, mayDelete?: boolean, mayEdit?: boolean, customize?: boolean, customized?: boolean, generate?: boolean, editbarpaths?: string[], buttonIndex?: number, disableAddToTop?: boolean, newbarpaths?: { path: string, maxreached: boolean }[] }) {
    if (message.action === 'scroll') {
      $editorStore.scrollY = message.scrollTop!
      return
    }
    if (message.action === 'drag') {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local Set is sent via postMessage, never used reactively
      const validdrops = new Set<string>()
      for (const p of message.allpaths ?? []) {
        if (pageEditorStore.validMove($editorStore.page.data, message.path, p)) validdrops.add(p)
      }
      iframe.contentWindow?.postMessage({ validdrops }, '*')
    } else if (message.action === 'maymove') {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local Set is sent via postMessage, never used reactively
      const movablePaths = new Set<string>()
      for (const p of message.editbarpaths ?? []) {
        for (const t of message.allpaths ?? []) {
          if (pageEditorStore.validMove($editorStore.page.data, p, t)) movablePaths.add(p)
        }
      }
      iframe.contentWindow?.postMessage({ movablePaths }, '*')
    } else if (message.action === 'select') {
      pageEditorStore.select(message.path, message.label, message.maxreached, message.mayDelete, message.mayEdit, message.customize ? { customized: !!message.customized, generate: !!message.generate } : undefined)
    } else if (message.action === 'edit') {
      pageEditorStore.editComponentShowModal(message.path)
    } else if (message.action === 'restore') {
      pageEditorStore.restoreDefaultShowModal(message.path)
    } else if (message.action === 'cut') {
      handleCopyAndCut(true)
    } else if (message.action === 'copy') {
      handleCopyAndCut(false)
    } else if (message.action === 'paste') {
      if ($editorStore.pasteAllowed) {
        pageEditorStore.pasteComponent($editorStore.selectedPath)
          .then(refreshIframe).catch(console.error)
      }
    } else if (message.action === 'pasteAtPath') {
      pageEditorStore.select(message.path)
      pageEditorStore.pasteComponent(message.path)
        .then(refreshIframe).catch(console.error)
    } else if (message.action === 'cancelCopy') {
      pageEditorStore.clearClipboard()
      iframe.contentWindow?.postMessage({ action: 'cancelcopy' }, '*')
    } else if (message.action === 'create') {
      if (message.generate) void pageEditorStore.generateComponentShowModal(message.path)
      else void pageEditorStore.addComponentShowModal(message.path, refreshIframe, message.disableAddToTop ?? false, addToTop)
    } else if (message.action === 'del') {
      pageEditorStore.removeComponentShowModal(message.path)
    } else if (message.action === 'drop') {
      pageEditorStore.moveComponent(message.from!, message.to!)
        .then(refreshIframe).catch(console.error)
    } else if (message.action === 'deselect') {
      pageEditorStore.select(undefined)
    } else if (message.action === 'jump') {
      void goto(resolve('/pages/[id]', { id: message.pageId! }))
    } else if (message.action === 'menu') {
      panelelement.querySelector<HTMLElement>('.actions li button')?.focus()
    } else if (message.action === 'save') {
      pageEditorStore.saveState(message.state)
    } else if (message.action === 'pagebarFocus') {
      if (isNotNull(message.buttonIndex)) {
        document.getElementById(`pagebar-button-${message.buttonIndex}`)?.focus()
      }
    } else if (message.action === 'maypaste') {
      // need to determine which of the newbarpaths allow the clipboard component to be pasted
      // then send them back so the buttons can be turned on.
      if ($actionsStore.clipboardActive) {
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local Set is sent via postMessage, never used reactively
        const validPastePaths = new Set<string>()
        for (const p of message.newbarpaths ?? []) {
          if (pageEditorStore.allowPasteInArea(p.path, p.maxreached, $pageEditorStore)) validPastePaths.add(p.path)
        }
        iframe.contentWindow?.postMessage({ validPastePaths }, '*')
      }
    }
  }

  function cancelModal () {
    const returnPath = $editorStore.selectedPath
    pageEditorStore.cancelModal()
    iframe.contentWindow?.postMessage({ focus: returnPath }, '*')
  }

  function handleCopyAndCut (isCut: boolean) {
    if (isCut) {
      pageEditorStore.cutComponent($editorStore.selectedPath)
    } else {
      pageEditorStore.copyComponent($editorStore.selectedPath)
    }
    if ($actionsStore.clipboardActive) {
      iframe.contentWindow?.postMessage({ action: 'clipboardactive' }, '*')
    }
  }

  async function refreshIframe () {
    iframe.src = iframe.src // force refresh the iframe
  }

  async function onGenerateComponentContinue () {
    await pageEditorStore.generateComponentContinue(refreshIframe)
  }

  function onAddComponentChooseTemplate (templateKey: string) {
    return async () => await pageEditorStore.addComponentChooseTemplate(templateKey, refreshIframe, addToTop)
  }

  async function onAddComponentValidate (data: any) {
    const resp = await pageEditorStore.addComponentSubmit(data, true, addToTop)
    return resp?.messages ?? []
  }

  async function onAddComponentSubmit (data: any) {
    const resp = await pageEditorStore.addComponentSubmit(data, false, addToTop)
    if (resp.success) {
      await refreshIframe()
    }
    return resp
  }

  async function onEditComponentValidate (data: any) {
    const resp = await pageEditorStore.editComponentSubmit(data, true)
    return resp?.messages ?? []
  }

  async function onEditComponentSubmit (data: any) {
    const resp = await pageEditorStore.editComponentSubmit(data)
    if (resp.success) await refreshIframe()
    return resp
  }

  async function onDeleteComponentSubmit () {
    const resp = await pageEditorStore.removeComponentSubmit()
    if (resp?.success) await refreshIframe()
  }

  async function onEditPagePropertiesValidate (data: any) {
    const resp = await pageEditorStore.editPropertiesSubmit(data, true)
    return resp!.messages
  }

  async function onEditPagePropertiesSubmit (data: any) {
    const resp = await pageEditorStore.editPropertiesSubmit(data)
    if (resp?.success) await refreshIframe()
    return resp!
  }

  function onUserButtonClick (button: NonNullable<UITemplate['pageBarButtons']>[0], buttonIndex: number) {
    return () => {
      iframe.contentWindow?.postMessage({ action: 'pagebar', label: button.label, buttonIndex }, '*')
    }
  }

  function messages (el: HTMLIFrameElement) {
    iframe = el
    const handler = (e: MessageEvent) => { if (e.source === el.contentWindow) onMessage(e.data) }
    window.addEventListener('message', handler)
    return {
      destroy: () => window.removeEventListener('message', handler)
    }
  }

  function onReturnFocus () {
    iframe.contentWindow?.postMessage({ focus: $editorStore.selectedPath }, '*')
  }

  onMount(() => {
    if (location.hash === '#versions') {
      pageEditorStore.versionsShowModal()
      history.replaceState(null, '', ' ')
    }
  })

  // when the editor navigates to another page tab, we need to reset the iframe or
  // else the new tab will activate while the old iframe is stuck on the old page
  let navigating = true
  beforeNavigate(navigation => {
    if (navigation.to?.route.id === navigation.from?.route.id && navigation.to?.params?.id !== navigation.from?.params?.id) {
      navigating = true
      // eslint-disable-next-line svelte/no-reactive-reassign -- intentionally show the spinner until the new page's data replaces `loaded`
      loaded = false
    }
  })
  async function iframeload () {
    if (navigating) {
      navigating = false
    } else {
      // notify the page about the last known scroll and bar selection state so it can load it up nicely
      iframe.contentWindow?.postMessage({ scrollTop: $editorStore.scrollY ?? 0, selectedPath: `${$editorStore.selectedPath}${addToTop ? '.0' : ''}`, state: $editorStore.state }, '*')
      addToTop = false
    }
  }
  $: status = $editorStore.page.published ? ($editorStore.page.hasUnpublishedChanges ? 'modified' as const : 'published' as const) : 'unpublished' as const
  $: iframesrc = navigating || !loaded
    ? `${environmentConfig.renderBase}/.editing/${schemaVersion}/spinner.html`
    : editable && !$editorStore.previewing
      ? `${environmentConfig.renderBase}/.edit${$pageStore.path}`
      : (
        $editorStore.previewing?.fromVersion?.version
          ? `${environmentConfig.renderBase}/.compare/${$editorStore.previewing.fromVersion.version}/${$editorStore.previewing.version.version ?? 'latest'}${$pageStore.path}`
          : `${environmentConfig.renderBase}/.preview/${$editorStore.previewing?.version.version ?? 'latest'}${$pageStore.path}`
      )
  const actionPanelTarget: { target: string | undefined } = { target: undefined }
  setContext('ActionPanelTarget', { getTarget: () => actionPanelTarget.target })
  $: actionPanelTarget.target = $editorStore.page.path

  $: deviceWidths = keyby(pagetemplate.devicePreview?.sizes ?? [
    { label: 'Desktop' },
    { label: 'Tablet', width: 800 },
    { label: 'Mobile', width: 400 }
  ], 'label')
  $: deviceDefault = Object.values(deviceWidths).reduce((acc, curr) => !(acc.default) && ((curr.width ?? Number.MAX_SAFE_INTEGER) > (acc.width ?? Number.MAX_SAFE_INTEGER) || curr.default) ? curr : acc, Object.values(deviceWidths)[0])
  $: allowEditorMaxWidth = !!$editorStore.previewing || !!pagetemplate.devicePreview?.showWhileEditing
  $: resolvedDevice = $editorStore.device ?? deviceDefault.label
  $: editorMaxWidth = allowEditorMaxWidth ? ((deviceWidths[resolvedDevice]?.width ?? 0) > 0 ? deviceWidths[resolvedDevice]?.width + 'px' : undefined) : undefined

  let addToTop = false

  $: previewURL = `${environmentConfig.renderBase}/.preview/latest${$pageStore.path}.html`
  $: showLiveURL = $pageStore.site.url?.prefix && $pageStore.pagetree.type !== 'ARCHIVE'
  $: liveURL = showLiveURL ? `${$pageStore.site.url!.prefix.replace(/\/$/, '')}${$pageStore.path.replace('/' + $pageStore.site.name, '')}` : undefined

  async function copyURL (url: string, label: string) {
    try {
      await navigator.clipboard.writeText(url)
      toast(`Copied ${label} to clipboard.`, 'success')
    } catch (e) { console.error(e) }
  }
</script>

{#if $editorStore.previewing && ($editorStore.previewing.version.version !== $editorStore.page.version.version || $editorStore.previewing?.fromVersion)}
  <div class="version-preview">
    {#if $editorStore.previewing?.fromVersion}
      <VersionView version={$editorStore.previewing.fromVersion} sidebyside={true} latestVersion={$editorStore.page.version.version} publishedVersion={$editorStore.page.versions[0]?.version} page={$editorStore.page} on:cancel={() => pageEditorStore.cancelPreview()} on:restore={e => pageEditorStore.initRestore(e.detail)}/>
    {/if}
    <VersionView version={$editorStore.previewing.version} sidebyside={!!$editorStore.previewing?.fromVersion} latestVersion={$editorStore.page.version.version} publishedVersion={$editorStore.page.versions[0]?.version} page={$editorStore.page} on:cancel={() => pageEditorStore.cancelPreview()} on:restore={e => pageEditorStore.initRestore(e.detail)}/>
  </div>
{:else}
  <ActionPanel bind:panelelement actionsTitle={$editorStore.selectedPath ? $editorStore.selectedLabel ?? '' : 'Page Actions'} actions={getActions($actionsStore.selectedPath, $editorStore.previewing, $pageStore, $editorStore.selectedCustomize)} on:returnfocus={onReturnFocus}>
    <div class="page-bar"><span>{$editorStore.page.path}</span>
      {#if !$editorStore.previewing || allowEditorMaxWidth}
        <div class="page-bar-controls">
          {#if !$editorStore.previewing}
            <div class="page-bar-buttons {pagetemplate.pageBarButtons ? 'has-buttons' : ''}">
              {#each pagetemplate.pageBarButtons ?? [] as button, idx (button.label)}
                {#if !button.shouldAppear || button.shouldAppear($editorStore.page.data, $editorStore.page.path)}
                  <button id={`pagebar-button-${idx}`} type="button" class="user-button" on:click={onUserButtonClick(button, idx)}>
                    <Icon icon={button.icon} hiddenLabel={button.hideLabel ? button.label : undefined} />
                    {#if !button.hideLabel}{button.label}{/if}
                  </button>
                {/if}
              {/each}
              <button id="btn-view-url" type="button" class="user-button" on:click={() => pageEditorStore.viewURLShowModal()}>View URL</button>
            </div>
          {/if}
          {#if allowEditorMaxWidth}
            <select value={resolvedDevice} on:change={function () { pageEditorStore.setPreviewMode(this.value) }}>
              {#each Object.keys(deviceWidths) as device (device)}
                <option value={device}>{deviceWidths[device].label}</option>
              {/each}
            </select>
          {/if}
        </div>
      {/if}
    </div>
    <iframe use:messages src={iframesrc} title="page preview for editing" on:load={iframeload} class:devicemode={editorMaxWidth != null} style:max-width={editorMaxWidth}></iframe>
    <div slot="bottom" class="status {status}" let:panelHidden><Icon width="1.1em" inline icon={statusIcon[status]} hiddenLabel={panelHidden ? titleCase(status) : undefined}/>{#if !panelHidden}<span>{titleCase(status)}</span>{/if}</div>
  </ActionPanel>
{/if}

{#if $editorStore.modal === 'edit' && $editorStore.editing}
  {@const template = templateRegistry.getTemplate($editorStore.editing.templateKey)}
  {#if template?.dialog}
    <FormDialog {chooserClient} {dataChooserClient} {tagClient} icon={template.icon} title={template.name} preload={$editorStore.editing.data} submit={onEditComponentSubmit} validate={onEditComponentValidate} on:escape={cancelModal} let:data>
      <svelte:component this={template.dialog} creating={false} page={$editorStore.page} path={$editorStore.editing.path} {data} templateProperties={pagetemplate.templateProperties} {environmentConfig} />
    </FormDialog>
  {:else}
    <Dialog title="Unrecognized Template" on:continue={cancelModal} on:escape={cancelModal}>This content uses an unrecognized template. Please contact support for assistance.</Dialog>
  {/if}
{:else if $editorStore.modal === 'create' && $editorStore.creating }
  {#if $editorStore.creating.templateKey}
    {@const template = templateRegistry.getTemplate($editorStore.creating.templateKey)}
    {#if template}
      <!-- a generate create only shows the dialog after the API rejected the template's minimal data,
           and then preloads the generated id -->
      {#if template.dialog && !$editorStore.creating.generate}
        <FormDialog {chooserClient} {dataChooserClient} {tagClient} icon={template.icon} title={template.name} preload={$editorStore.creating.data} submit={onAddComponentSubmit} validate={onAddComponentValidate} on:escape={cancelModal} let:data>
          <svelte:component this={template.dialog} creating={true} page={$editorStore.page} path={$editorStore.creating.componentEventualPath} {data} templateProperties={pagetemplate.templateProperties} {environmentConfig} />
        </FormDialog>
      {/if}
    {:else}
      <Dialog title="Unrecognized Template" on:continue={cancelModal} on:escape={cancelModal}>This content uses an unrecognized template. Please contact support for assistance.</Dialog>
    {/if}
  {:else}
    <Dialog title="What would you like to add?" cancelText="Cancel" continueText="" size="large" on:escape={cancelModal}>
      {#if $editorStore.creating.availableComponents.length}
        <Tabs tabs={$editorStore.creating.availableComponentsByCategory.map(cat => ({ name: cat.category }))} accordionOnMobile={false}>
          {#each $editorStore.creating.availableComponentsByCategory as { category, templates } (category)}
            <Tab name={category}>
              {#if !$editorStore.creating.disableAddToTop && get($editorStore.page.data, $editorStore.creating.path)?.length}
              <form class="position-form">
                <div class="position-label">Positioning</div>
                <div id={`position-help-${category}`} class="position-help">By default your new element will be at the bottom of the area.</div>
                <label for={`position-${category}`}>
                  <Checkbox id={`position-${category}`} name="addtotop" value={addToTop} onChange={() => { addToTop = !addToTop }} descid={`position-help-${category}`}/>
                  Add this to the top of the area.
                </label>
              </form>
              {/if}
              <div class="chooser-container">
                <div class="component-chooser">
                  {#each templates as availableComponent (availableComponent.templateKey)}
                    {@const templateIcon = availableComponent.preview ?? availableComponent.icon}
                    <button type="button" on:click={onAddComponentChooseTemplate(availableComponent.templateKey)}>
                      {#if isNotNull(templateIcon)}
                        <div class="chooser-icon" class:iconify-icon={!templateIcon?.raw}>
                          <Icon icon={templateIcon} height="50%" />
                        </div>
                      {/if}
                      <span class="component-name">{availableComponent.name}{#if !availableComponent.useOnPageWithoutRole} <span class="admin-component">[!]</span>{/if}</span>
                    </button>
                  {/each}
                </div>
              </div>
            </Tab>
          {/each}
        </Tabs>
      {:else}
        No components to add.
      {/if}
    </Dialog>
  {/if}
{:else if $editorStore.modal === 'generate' && $editorStore.creating}
  <Dialog icon={plusIcon} title={($editorStore.selectedPath === $editorStore.creating.path ? $editorStore.selectedLabel : undefined) || 'Customize'} cancelText="No" continueText="Yes" on:escape={cancelModal} on:continue={onGenerateComponentContinue}>
    Do you want to customize this section?
  </Dialog>
{:else if $editorStore.modal === 'delete' && $editorStore.editing}
  {@const template = templateRegistry.getTemplate($editorStore.editing.templateKey)}
  <Dialog icon={template?.icon} title="Delete {template?.name ?? 'Content'}" cancelText="Cancel" continueText="Delete" on:escape={cancelModal} on:continue={onDeleteComponentSubmit}>
    Are you sure you want to delete the {template?.name ?? 'unrecognized content'}?
  </Dialog>
{:else if $editorStore.modal === 'restore' && $editorStore.editing}
  {@const template = templateRegistry.getTemplate($editorStore.editing.templateKey)}
  <Dialog icon={eraser} title="Restore Default Content" cancelText="Cancel" continueText="Restore" on:escape={cancelModal} on:continue={onDeleteComponentSubmit}>
    This will remove your customized {template?.name ?? 'content'} and show the default content again.
  </Dialog>
{:else if $editorStore.modal === 'properties' && $editorStore.editing}
  {@const template = templateRegistry.getTemplate($editorStore.editing.templateKey)}
  <FormDialog {chooserClient} {dataChooserClient} {tagClient} icon={template?.icon} title="Edit Page Properties" submit={onEditPagePropertiesSubmit} validate={onEditPagePropertiesValidate} on:escape={cancelModal} preload={$editorStore.editing.data} let:data>
    {#if template?.dialog}
      <svelte:component this={template.dialog} creating={false} page={$editorStore.page} {data} templateProperties={template.templateProperties} {environmentConfig} />
    {:else}
      <span>This content uses an unrecognized template. Please contact support for assistance.</span>
    {/if}
  </FormDialog>
{:else if $editorStore.modal === 'editschedule'}
  <SchedulePublishDialog {page} on:escape={cancelModal} on:saved={cancelModal} />
{:else if $editorStore.modal === 'versions'}
  {@const page = $editorStore.page}
  <VersionHistory dataId={page.id} preview={v => { navigating = true; pageEditorStore.previewVersion(v) }} compare={(v1, v2) => pageEditorStore.compareVersions(v1, v2)} history={api.getPageVersions(page.id)} on:escape={cancelModal} />
{:else if $editorStore.restoreVersion != null}
  <Dialog title="Are You Sure?" cancelText="Cancel" continueText="Restore" on:escape={() => pageEditorStore.cancelRestore()} on:continue={async () => await pageEditorStore.restoreVersion()}>
    Restoring will create a new "latest" version with all the content from this version. All existing versions will remain.
  </Dialog>
{:else if $editorStore.modal === 'viewURL'}
  <Dialog title="Page URL" on:escape={cancelModal} continueText="Close" on:continue={cancelModal}>
    <div class="url-row">
      <div class="url-label">Preview URL</div>
      <div class="url-value-row">
        <div class="url-value">{previewURL}</div>
        <button type="button" class="url-copy" on:click={async () => await copyURL(previewURL, 'Preview URL')}>
          <Icon icon={clipboardFill} hiddenLabel="Copy Preview URL" inline />
          Copy
        </button>
      </div>
    </div>
    {#if liveURL}
      <div class="url-row">
        <div class="url-label">Live URL</div>
        <div class="url-value-row">
          <div class="url-value">{liveURL}</div>
          <button type="button" class="url-copy" on:click={async () => await copyURL(liveURL, 'Live URL')}>
            <Icon icon={clipboardFill} hiddenLabel="Copy Live URL" inline />
            Copy
          </button>
        </div>
        {#if $pageStore.pagetree.type === 'SANDBOX'}
          <div class="url-warning">This URL will not lead to a live page yet because this page is in a sandbox.</div>
        {:else if !$pageStore.published}
          <div class="url-warning">This URL will not lead to a live page until the page is published.</div>
        {/if}
      </div>
    {:else if $pageStore.pagetree.type !== 'ARCHIVE'}
      <div class="url-row no-url">No live URL has been entered for this site.</div>
    {/if}
  </Dialog>
{/if}

<style>
  iframe {
    display: block;
    border: 0;
    width: 100%;
    height: calc(100% - 2em);
    margin: 0 auto;
  }
  iframe.devicemode {
    border: 1px solid #757575;
  }

  .position-form {
    margin-bottom: 1.5em;
  }

  .position-label {
    display: block;
    margin-bottom: 0.3em;
    font-weight: 500;
  }

  .position-help {
    font-size: 0.9em;
    color: #595959;
    line-height: 1.25em;
    margin-bottom: 0.4em;
  }

  .chooser-container {
    container-type: inline-size;
  }

  .component-chooser {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr 1fr;
    grid-gap: 1em;
    place-content: center center;
    grid-auto-rows: 1fr;
  }
  .component-chooser button {
    aspect-ratio: 1;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    container-type: inline-size;
    container-name: chooser-button;
    color: black;
    border-radius: 0.25em;
    border: 1px solid #808080;
    background-color: #ebebeb;
  }
  .component-chooser button:hover {
    background-color: #d6d6d6;
  }
  .chooser-icon {
    height: 60%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    width: 100%;
  }
  .component-name {
    font-size: 1em;
  }
  .admin-component {
    margin-left: 0.2em;
    letter-spacing: 0.1em;
  }
  @container (max-width: 600px) {
    .component-chooser {
      grid-template-columns: 1fr 1fr;
    }
  }
  @container (max-width: 250px) {
    .component-chooser {
      grid-template-columns: 1fr;
    }
  }
  @container chooser-button (max-width: 125px) {
    .chooser-icon {
      height: 50%;
    }
    .component-name {
      font-size: 0.8em;
    }
  }
  .page-bar {
    background-color: var(--dg-page-bar-bg, #501214);
    color: var(--dg-page-bar-text, white);
    padding: 0.2em 0.5em;
    display: flex;
    align-items: center;
  }
  .page-bar > span {
    margin-right: auto;
  }
  .page-bar-version {
    font-size: 0.9em;
    margin-left: 0.5em;
  }
  .page-bar .user-button {
    color: black;
    border-radius: 2px;
    border: 1px solid #757575;
  }
  .page-bar .page-bar-controls {
    display: flex;
    gap: 1.5em;
  }
  .page-bar .page-bar-controls .page-bar-buttons {
    display: flex;
    gap: 0.5em;
  }
  @media screen and (max-width: 50em) {
    .page-bar {
      flex-direction: column;
    }
    .page-bar .page-bar-buttons.has-buttons {
      margin-top: 0.5em;
    }
    .page-bar .page-bar-controls {
      justify-content: space-between;
      width: 100%;
    }
  }
  .status {
    font-size: 0.9em;
  }
  .status span {
    color: var(--action-panel-text, white);
  }
  .status.published {
  color: var(--dosgato-green, #689600);
  }
  .status.modified {
    color: var(--dosgato-yellow, #ffbf28);
  }
  .status.unpublished {
    color: var(--dosgato-red, #9a3332);
  }
  .url-row {
    margin-bottom: 1em;
  }
  .url-row:last-child {
    margin-bottom: 0;
  }
  .url-label {
    font-weight: 600;
    margin-bottom: 0.25em;
  }
  .url-value-row {
    display: flex;
    align-items: stretch;
    gap: 0.5em;
  }
  .url-value {
    flex: 1;
    padding: 0.4em 0.6em;
    background-color: #f2f2f2;
    border: 1px solid #cccccc;
    border-radius: 2px;
    word-break: break-all;
    font-family: monospace;
    font-size: 0.9em;
  }
  .url-copy {
    display: inline-flex;
    align-items: center;
    gap: 0.3em;
    padding: 0.3em 0.7em;
    border: 1px solid #757575;
    border-radius: 2px;
    background-color: #ebebeb;
    cursor: pointer;
    white-space: nowrap;
  }
  .url-copy:hover {
    background-color: #d6d6d6;
  }
  .url-warning {
    margin-top: 0.4em;
    font-size: 0.9em;
    color: var(--dosgato-red, #9a3332);
  }
  .url-row.no-url {
    font-style: italic;
    color: #595959;
  }
  .version-preview {
    display: flex;
    flex-wrap: nowrap;
    justify-content: space-between;
    width: 100%;
    max-width: 100em;
    margin: 0 auto;
  }
</style>
