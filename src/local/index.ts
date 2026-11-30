import type { UIConfig } from '@dosgato/templating'
import { redirect } from '@sveltejs/kit'
import { articleTemplate } from './article.js'
import { buildingDataTemplate } from './building.js'
import { colorDataTemplate } from './colordata.js'
import { linkTestComponentTemplate } from './linkcomponent.js'
import { dynamicOnlyComponentTemplate } from './dynamiconly.js'
import { generateSectionTemplate } from './generate.js'
import { ownBarComponentTemplate } from './ownbar.js'
import { panelTemplate } from './panel.js'
import { quoteTemplate } from './quote.js'
import { pageTemplate1 } from './pagetemplate1.js'
import { pageTemplate2 } from './pagetemplate2.js'
import { pageTemplate3 } from './pagetemplate3.js'
import { pageTemplate4 } from './pagetemplate4.js'
import { pageTemplate5 } from './pagetemplate5.js'
import { richText } from './richtext.js'
import { HorizontalRule } from './horizontalrule.js'
import { teamTemplate } from './team.js'
import { teamMemberTemplate } from './teammember.js'
import { textImage } from './textimage.js'
import AssetDialog from './AssetDialog.svelte'
import { columnLayoutComponentTemplate } from './columnlayout.js'
import DocumentsDialog from './DocumentsDialog.svelte'
import lifeBuoy from '@iconify-icons/ph/lifebuoy'
import { songTemplate } from './song.js'

export const uiConfig: UIConfig = {
  templates: [
    articleTemplate,
    buildingDataTemplate,
    colorDataTemplate,
    linkTestComponentTemplate,
    dynamicOnlyComponentTemplate,
    ownBarComponentTemplate,
    generateSectionTemplate,
    quoteTemplate,
    HorizontalRule,
    panelTemplate,
    pageTemplate1,
    pageTemplate2,
    pageTemplate3,
    pageTemplate4,
    pageTemplate5,
    richText,
    songTemplate,
    textImage,
    columnLayoutComponentTemplate,
    teamTemplate,
    teamMemberTemplate,
    { templateKey: 'documents', dialog: DocumentsDialog }
  ],
  login: {
    handleUnauthorized (environmentConfig: any) {
      const authRedirect = new URL(environmentConfig.authRedirect)
      authRedirect.searchParams.set('returnUrl', `${location.origin}/.admin`)
      authRedirect.searchParams.set('requestedUrl', location.href)
      throw redirect(302, authRedirect.toString())
    },

    getRedirect ({ url }: { url: URL }) {
      const { searchParams } = url
      return searchParams.get('requestedUrl') ?? undefined
    },

    getToken ({ url }: { url: URL }) {
      const { searchParams } = url
      return searchParams.get('unifiedJwt') ?? undefined
    }
  },
  environmentTitle: () => 'DEV',
  assetMeta: {
    dialog: AssetDialog,
    details: meta => ({ Title: meta.title ?? 'Not Provided', Description: meta.description ?? 'Not Provided' })
  },
  logo: () => {
    if (window.matchMedia('(max-width: 600px)').matches) {
      return {
        raw: true, width: 26, height: 50, body: `
          <svg height="50" width="26" viewBox="0 0 26 50" xmlns="http://www.w3.org/2000/svg">
            <text x="0" y="40" font-family="Arial, sans-serif" font-size="40" fill="#501214">d</text>
          </svg>`
      }
    } else {
      return {
        raw: true, width: 140, height: 50, body: `
        <svg height="50" viewBox="0 0 140 50" xmlns="http://www.w3.org/2000/svg">
          <text x="0" y="38" font-family="Arial, sans-serif" font-size="38" fill="#501214">dosgato</text>
        </svg>`
      }
    }
  },
  profileMenuLinks: [
    { label: 'Support', url: 'https://www.google.com', icon: lifeBuoy }
  ],
  uiInteractionsLogger (event, environmentConfig) {
    const token = sessionStorage.getItem('token') ?? ''
    fetch(`${environmentConfig.apiBase}/analytics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify([event])
    }).catch(console.error)
  },
  dashboardActions: {
    contactSupportUrl: 'https://www.example.com',
    defineAccessLevelUrl: 'https://www.example.com',
    definePagetreeUrl: 'https://www.example.com',
    defineRolesUrl: 'https://www.example.com',
    requestSiteDecommissionUrl: 'https://www.example.com',
    updateWebsiteManagementUrl: 'https://www.example.com'
  }
}
