// Hermes desktop UI for va-claims: a full-page VA benefits tracker.
// Plain ESM, loaded uncompiled: no JSX, only @hermes/plugin-sdk + react imports.
// Backed by the plugin's Python API at /api/plugins/va-claims/ via ctx.rest.

import {
  Badge,
  Button,
  Codicon,
  EmptyState,
  ErrorState,
  host,
  Input,
  PALETTE_AREA,
  ROUTES_AREA,
  Separator,
  SIDEBAR_NAV_AREA,
  Skeleton,
  StatusDot,
  Tabs,
  TabsList,
  TabsTrigger,
  useMutation,
  usePluginI18n,
  useQuery,
  useQueryClient
} from '@hermes/plugin-sdk'
import { useState } from 'react'
import { jsx as rawJsx, jsxs as rawJsxs } from 'react/jsx-runtime'

// React wants `key` as the third argument of jsx(), not inside props.
const keyed = fn => (type, props) => {
  if (props && 'key' in props) {
    const { key, ...rest } = props
    return fn(type, rest, key)
  }
  return fn(type, props)
}
const jsx = keyed(rawJsx)
const jsxs = keyed(rawJsxs)

const ID = 'va-claims'
const ROUTE = '/va-benefits'

let CTX = null

const EN = {
  title: 'VA Benefits',
  openCommand: 'Open VA Benefits',
  icnPlaceholder: 'ICN (blank = default)',
  refresh: 'Refresh',
  tabOverview: 'Overview',
  tabGuide: 'Guide',
  sectionBenefits: 'Benefits',
  sectionClaims: 'Disability claims',
  openCount: n => `${n} open`,
  sectionDeadlines: 'Deadlines',
  sectionIntents: 'Intents to file',
  notTracked: 'not tracked',
  expiresPrefix: 'expires',
  noClaimsTitle: 'No claim snapshots yet',
  noClaimsDesc: 'Ask the bot or schedule a cron job to run va_claim_track.',
  noDeadlinesTitle: 'No deadlines recorded',
  noDeadlinesDesc: 'Add one below or ask the bot in chat: "remind me my VGLI window closes".',
  deadlineLabelPlaceholder: 'Deadline label (e.g. VGLI conversion)',
  deadlineDuePlaceholder: 'YYYY-MM-DD',
  addDeadline: 'Add',
  deadlineAdded: 'Deadline saved',
  loadErrorTitle: 'Could not load VA benefits',
  guideErrorTitle: 'Could not load filing guide',
  retry: 'Retry',
  docsNeeded: 'VA needs documents from you',
  devLetter: 'Development letter sent — respond within 1 year',
  estCompletion: d => `Estimated completion: ${d}`,
  contentions: list => `Contentions: ${list}`,
  snapshotPrefix: 'snapshot',
  overdue: d => `overdue ${d}d`,
  daysLeft: d => `${d}d left`,
  unknown: 'unknown',
  claimFallback: 'Claim'
}

const REDESIGN_EN = {
  noClaimsDesc: 'Ask an agent or schedule a routine to run va_claim_track.',
  noDeadlinesDesc: 'Add one below or ask an agent in chat: "remind me my VGLI window closes".'
}

const PROGRAMS = [
  { id: 'disability', label: 'Disability' },
  { id: 'education', label: 'GI Bill' },
  { id: 'health', label: 'VA Health' },
  { id: 'champva', label: 'CHAMPVA' },
  { id: 'life_insurance', label: 'SGLI/VGLI' },
  { id: 'pension', label: 'Pension' },
  { id: 'voc_rehab', label: 'VR&E' }
]

const PHASES = [
  'Claim received',
  'Initial review',
  'Evidence gathering, review, and decision',
  'Preparation for notification',
  'Complete'
]

const GUIDE_TOPICS = ['file', 'evidence', 'status', 'ratings', 'representatives', 'timeline', 'appeals', 'programs']

// Disk plugins are not scanned by Tailwind. Layout and Portal surface styling
// live here using Hermes 1.0 Portal semantic tokens with classic fallbacks;
// SDK primitives own their own chrome.
const CSS = `
.va-claims-page{height:100%;width:100%;overflow:auto;box-sizing:border-box;background:var(--portal-page-background,var(--portal-surface-stage,var(--ui-editor-surface-background,transparent)));color:var(--ui-text-primary,inherit)}
.va-claims-container{max-width:var(--portal-column-page,61.25rem);margin:0 auto;padding:1.5rem;display:flex;flex-direction:column;gap:1rem;box-sizing:border-box}
.va-claims-header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem}
.va-claims-title-group{display:flex;align-items:center;gap:.5rem;min-width:0}
.va-claims-title{font-size:1.125rem;font-weight:600;line-height:1.4;color:var(--ui-text-primary);margin:0}
.va-claims-controls{display:flex;align-items:center;gap:.5rem}
.va-claims-icn{width:14rem}
.va-claims-tabs-root{display:flex;flex-direction:column;gap:1rem}
.va-claims-tabs-list{width:fit-content}
.va-claims-stack{display:flex;flex-direction:column;gap:1.25rem}
.va-claims-section{display:flex;flex-direction:column;gap:.5rem}
.va-claims-section-head{display:flex;align-items:center;justify-content:space-between;gap:.5rem}
.va-claims-section-title{font-size:.75rem;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--ui-text-tertiary)}
.va-claims-program-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(13.5rem,1fr));gap:.625rem}
.va-claims-card{display:flex;flex-direction:column;gap:.375rem;padding:.75rem;background:var(--portal-surface-card,var(--ui-bg-card,transparent));border:1px solid var(--portal-stroke-hairline,var(--ui-stroke-tertiary,var(--ui-stroke-secondary)));border-radius:var(--portal-radius-card,4px)}
.va-claims-card[data-tracked="false"]{border-style:dashed;opacity:.68}
.va-claims-card-row{display:flex;align-items:center;justify-content:space-between;gap:.5rem}
.va-claims-card-lead{display:flex;align-items:center;gap:.5rem;min-width:0}
.va-claims-card-title{font-size:.8125rem;font-weight:500;color:var(--ui-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.va-claims-meta{font-size:.75rem;line-height:1.4;color:var(--ui-text-secondary)}
.va-claims-muted{font-size:.75rem;line-height:1.4;color:var(--ui-text-tertiary)}
.va-claims-faint{font-size:.6875rem;line-height:1.4;color:var(--ui-text-quaternary)}
.va-claims-accent{font-size:.75rem;line-height:1.4;color:var(--portal-text-brand,var(--ui-accent))}
.va-claims-danger{font-size:.75rem;line-height:1.4;color:var(--portal-text-danger,var(--ui-red))}
.va-claims-phase-track{display:flex;align-items:center;gap:.25rem;margin:.125rem 0}
.va-claims-phase-step{height:5px;flex:1;border-radius:var(--portal-radius-round,999px);background:var(--portal-stroke-control,var(--ui-stroke-secondary))}
.va-claims-phase-step[data-active="true"]{background:var(--portal-surface-brand,var(--ui-accent))}
.va-claims-list{display:flex;flex-direction:column;gap:.5rem}
.va-claims-deadline-row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.5rem .75rem;background:var(--portal-surface-card,var(--ui-bg-card,transparent));border:1px solid var(--portal-stroke-hairline,var(--ui-stroke-tertiary,var(--ui-stroke-secondary)));border-radius:var(--portal-radius-card,4px);font-size:.75rem}
.va-claims-deadline-copy{min-width:0;flex:1;color:var(--ui-text-primary)}
.va-claims-deadline-form{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-top:.25rem}
.va-claims-deadline-label{flex:1;min-width:12rem}
.va-claims-deadline-due{width:8.5rem}
.va-claims-guide-layout{display:grid;grid-template-columns:10rem minmax(0,1fr);gap:1rem;align-items:start}
@media (max-width:639.98px){.va-claims-guide-layout{grid-template-columns:1fr}}
.va-claims-guide-nav{display:flex;flex-direction:column;gap:.25rem}
.va-claims-guide-btn{display:flex;align-items:center;width:100%;padding:.375rem .625rem;border:1px solid transparent;border-radius:var(--portal-radius-control,3px);background:transparent;color:var(--ui-text-tertiary);font:inherit;font-size:.75rem;text-align:left;text-transform:capitalize;cursor:pointer}
.va-claims-guide-btn:hover{background:var(--portal-surface-row-hover,var(--ui-row-hover-background));color:var(--ui-text-primary)}
.va-claims-guide-btn[data-active="true"]{background:var(--portal-surface-selected,var(--portal-surface-row-hover,var(--ui-row-hover-background)));border-color:var(--portal-stroke-hairline,var(--ui-stroke-tertiary));color:var(--ui-text-primary);font-weight:500}
.va-claims-guide-btn:focus-visible{outline:2px solid var(--portal-focus-ring-color,var(--ui-accent));outline-offset:1px}
.va-claims-guide-body{padding:1rem;background:var(--portal-surface-card,var(--ui-bg-card,transparent));border:1px solid var(--portal-stroke-hairline,var(--ui-stroke-tertiary,var(--ui-stroke-secondary)));border-radius:var(--portal-radius-card,4px);white-space:pre-wrap;font-size:.8125rem;line-height:1.6;color:var(--ui-text-secondary)}
.va-claims-empty{min-height:6rem;padding:1rem;background:var(--portal-surface-card,var(--ui-bg-card,transparent));border:1px solid var(--portal-stroke-hairline,var(--ui-stroke-tertiary,var(--ui-stroke-secondary)));border-radius:var(--portal-radius-card,4px)}
.va-claims-skeleton-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(13.5rem,1fr));gap:.625rem}
.va-claims-skeleton-card{height:4.75rem;border-radius:var(--portal-radius-card,4px)}
`

function errText(e) {
  const raw = e instanceof Error ? e.message : String(e ?? '')
  const body = raw.replace(/^\d{3}:\s*/, '')
  try {
    const parsed = JSON.parse(body)
    if (parsed && typeof parsed.detail === 'string') return parsed.detail
  } catch { /* plain text */ }
  return body || 'Request failed'
}

async function api(path, opts) {
  if (!CTX) throw new Error('plugin backend not ready')
  return CTX.rest(path, opts)
}

// ------------------------------------------------------------------ widgets

function PhaseTrack({ status }) {
  const normalized = (status || '').toUpperCase().replace(/[_ ]/g, ' ')
  const idx = PHASES.findIndex(p => normalized.includes(p.toUpperCase().split(',')[0]))
  return jsx('div', {
    className: 'va-claims-phase-track',
    children: PHASES.map((p, i) =>
      jsx('div', {
        key: p,
        title: p,
        className: 'va-claims-phase-step',
        'data-active': String(i <= idx)
      })
    )
  })
}

function ClaimCard({ claim, t }) {
  const done = (claim.status || '').toUpperCase() === 'COMPLETE'
  return jsxs('div', {
    className: 'va-claims-card',
    children: [
      jsxs('div', {
        className: 'va-claims-card-row',
        children: [
          jsxs('div', {
            className: 'va-claims-card-lead',
            children: [
              jsx(StatusDot, { tone: done ? 'muted' : 'good' }),
              jsx('span', { className: 'va-claims-card-title', children: claim.claim_type || t('claimFallback') }),
              jsx('span', { className: 'va-claims-faint', children: `#${claim.claim_id}` })
            ]
          }),
          jsx(Badge, { variant: done ? 'success' : 'default', children: claim.status || t('unknown') })
        ]
      }),
      jsx(PhaseTrack, { status: claim.status }),
      claim.documents_needed ? jsx('div', { className: 'va-claims-danger', children: t('docsNeeded') }) : null,
      claim.development_letter_sent ? jsx('div', { className: 'va-claims-muted', children: t('devLetter') }) : null,
      claim.max_est ? jsx('div', { className: 'va-claims-faint', children: t('estCompletion', claim.max_est) }) : null,
      claim.contentions && claim.contentions.length
        ? jsx('div', {
            className: 'va-claims-muted',
            children: t('contentions', claim.contentions.map(c => c.diagnostic_text || c.name || c).join(', '))
          })
        : null,
      jsx('div', { className: 'va-claims-faint', children: `${t('snapshotPrefix')} ${claim.taken_at || ''}` })
    ]
  })
}

function ProgramGrid({ benefits, t }) {
  return jsx('div', {
    className: 'va-claims-program-grid',
    children: PROGRAMS.map(p => {
      const b = benefits[p.id]
      return jsxs('div', {
        key: p.id,
        className: 'va-claims-card',
        'data-tracked': String(Boolean(b)),
        children: [
          jsxs('div', {
            className: 'va-claims-card-row',
            children: [
              jsx('span', { className: 'va-claims-card-title', children: p.label }),
              b ? jsx(StatusDot, { tone: 'good' }) : null
            ]
          }),
          b && b.status ? jsx('div', { className: 'va-claims-meta', children: String(b.status) }) : null,
          b && b.detail ? jsx('div', { className: 'va-claims-faint', children: String(b.detail) }) : null,
          b && b.expires_on ? jsx('div', { className: 'va-claims-accent', children: `${t('expiresPrefix')} ${b.expires_on}` }) : null,
          !b ? jsx('div', { className: 'va-claims-faint', children: t('notTracked') }) : null
        ]
      })
    })
  })
}

function Deadlines({ items, t }) {
  if (!items || !items.length) {
    return jsx(EmptyState, {
      className: 'va-claims-empty',
      title: t('noDeadlinesTitle'),
      description: t('noDeadlinesDesc')
    })
  }
  return jsx('div', {
    className: 'va-claims-list',
    children: items.map(d => {
      const variant = d.days_left < 0 ? 'destructive' : d.days_left < 60 ? 'warn' : 'muted'
      return jsxs('div', {
        key: `${d.label}:${d.due}`,
        className: 'va-claims-deadline-row',
        children: [
          jsxs('div', {
            className: 'va-claims-deadline-copy',
            children: [
              jsx('span', { children: d.label }),
              d.note ? jsx('span', { className: 'va-claims-faint', children: ` — ${d.note}` }) : null
            ]
          }),
          jsx(Badge, {
            variant,
            children: d.days_left < 0 ? t('overdue', -d.days_left) : t('daysLeft', d.days_left)
          })
        ]
      })
    })
  })
}

function DeadlineForm({ icn, t }) {
  const queryClient = useQueryClient()
  const [label, setLabel] = useState('')
  const [due, setDue] = useState('')
  const mutation = useMutation({
    mutationFn: body => api('/deadline', { method: 'POST', body }),
    onSuccess: () => {
      setLabel('')
      setDue('')
      host.notify({ kind: 'success', message: t('deadlineAdded') })
      void queryClient.invalidateQueries({ queryKey: [ID, 'summary'] })
    },
    onError: err => {
      host.notify({ kind: 'error', message: errText(err) })
    }
  })

  const submit = e => {
    e.preventDefault()
    const cleanLabel = label.trim()
    const cleanDue = due.trim()
    if (!cleanLabel || !cleanDue || mutation.isPending) return
    mutation.mutate({ icn: icn || '', label: cleanLabel, due: cleanDue })
  }

  return jsxs('form', {
    className: 'va-claims-deadline-form',
    onSubmit: submit,
    children: [
      jsx(Input, {
        placeholder: t('deadlineLabelPlaceholder'),
        value: label,
        onChange: e => setLabel(e.target.value),
        className: 'va-claims-deadline-label'
      }),
      jsx(Input, {
        placeholder: t('deadlineDuePlaceholder'),
        value: due,
        onChange: e => setDue(e.target.value),
        className: 'va-claims-deadline-due'
      }),
      jsx(Button, {
        type: 'submit',
        size: 'sm',
        loading: mutation.isPending,
        disabled: mutation.isPending || !label.trim() || !due.trim(),
        children: t('addDeadline')
      })
    ]
  })
}

// ------------------------------------------------------------------ tabs

function OverviewTab({ icn, summary, t }) {
  if (summary.isError) {
    return jsx(ErrorState, {
      title: t('loadErrorTitle'),
      description: errText(summary.error),
      children: jsx(Button, { size: 'sm', variant: 'outline', onClick: () => void summary.refetch(), children: t('retry') })
    })
  }
  if (summary.isPending || !summary.data) {
    return jsx('div', {
      className: 'va-claims-skeleton-grid',
      children: PROGRAMS.slice(0, 4).map(p => jsx(Skeleton, { key: p.id, className: 'va-claims-skeleton-card' }))
    })
  }
  const s = summary.data
  const openClaims = s.open_claims || []
  const closedClaims = s.closed_claims || []
  const allClaims = [...openClaims, ...closedClaims]

  return jsxs('div', {
    className: 'va-claims-stack',
    children: [
      jsxs('section', {
        className: 'va-claims-section',
        children: [
          jsx('div', { className: 'va-claims-section-title', children: t('sectionBenefits') }),
          jsx(ProgramGrid, { benefits: s.benefits || {}, t })
        ]
      }),
      jsx(Separator, {}),
      jsxs('section', {
        className: 'va-claims-section',
        children: [
          jsxs('div', {
            className: 'va-claims-section-head',
            children: [
              jsx('div', { className: 'va-claims-section-title', children: t('sectionClaims') }),
              jsx(Badge, { variant: openClaims.length ? 'default' : 'muted', children: t('openCount', openClaims.length) })
            ]
          }),
          allClaims.length
            ? jsx('div', {
                className: 'va-claims-list',
                children: allClaims.map(c => jsx(ClaimCard, { key: c.claim_id, claim: c, t }))
              })
            : jsx(EmptyState, {
                className: 'va-claims-empty',
                title: t('noClaimsTitle'),
                description: t('noClaimsDesc')
              })
        ]
      }),
      jsx(Separator, {}),
      jsxs('section', {
        className: 'va-claims-section',
        children: [
          jsx('div', { className: 'va-claims-section-title', children: t('sectionDeadlines') }),
          jsx(Deadlines, { items: s.deadlines, t }),
          jsx(DeadlineForm, { icn, t })
        ]
      }),
      (s.intents || []).length
        ? jsxs('section', {
            className: 'va-claims-section',
            children: [
              jsx(Separator, {}),
              jsx('div', { className: 'va-claims-section-title', children: t('sectionIntents') }),
              jsx('div', {
                className: 'va-claims-list',
                children: s.intents.map((it, i) =>
                  jsx('div', {
                    key: `${it.filed_on || ''}-${i}`,
                    className: 'va-claims-card',
                    children: jsx('div', {
                      className: 'va-claims-muted',
                      children: `${it.filed_on}: ${(it.conditions || []).join(', ')} (${t('expiresPrefix')} ${it.expires_on})`
                    })
                  })
                )
              })
            ]
          })
        : null
    ]
  })
}

function GuideTab({ t }) {
  const [topic, setTopic] = useState('file')
  const guideQuery = useQuery({
    queryKey: [ID, 'guide', topic],
    queryFn: () => api(`/guide?topic=${encodeURIComponent(topic)}`),
    staleTime: 300000,
    retry: 0
  })

  return jsxs('div', {
    className: 'va-claims-guide-layout',
    children: [
      jsx('nav', {
        className: 'va-claims-guide-nav',
        'aria-label': t('tabGuide'),
        children: GUIDE_TOPICS.map(item =>
          jsx('button', {
            key: item,
            type: 'button',
            className: 'va-claims-guide-btn',
            'data-active': String(item === topic),
            onClick: () => setTopic(item),
            children: item
          })
        )
      }),
      guideQuery.isError
        ? jsx(ErrorState, {
            title: t('guideErrorTitle'),
            description: errText(guideQuery.error),
            children: jsx(Button, { size: 'sm', variant: 'outline', onClick: () => void guideQuery.refetch(), children: t('retry') })
          })
        : guideQuery.isPending
          ? jsx(Skeleton, { className: 'va-claims-skeleton-card' })
          : jsx('div', {
              className: 'va-claims-guide-body',
              children: guideQuery.data?.text || guideQuery.data?.error || ''
            })
    ]
  })
}

// ------------------------------------------------------------------ page

function BenefitsPage() {
  const t = usePluginI18n(ID)
  const [icn, setIcn] = useState('')
  const [tab, setTab] = useState('overview')

  const summary = useQuery({
    queryKey: [ID, 'summary', icn.trim()],
    queryFn: () => api(`/summary?icn=${encodeURIComponent(icn.trim())}`),
    retry: 0
  })

  return jsx('div', {
    className: 'va-claims-page',
    children: jsxs('div', {
      className: 'va-claims-container',
      children: [
        jsxs('header', {
          className: 'va-claims-header',
          children: [
            jsxs('div', {
              className: 'va-claims-title-group',
              children: [
                jsx(Codicon, { name: 'shield', size: 18 }),
                jsx('h1', { className: 'va-claims-title', children: t('title') })
              ]
            }),
            jsxs('div', {
              className: 'va-claims-controls',
              children: [
                jsx(Input, {
                  placeholder: t('icnPlaceholder'),
                  value: icn,
                  onChange: e => setIcn(e.target.value),
                  className: 'va-claims-icn',
                  'aria-label': t('icnPlaceholder')
                }),
                jsx(Button, {
                  size: 'sm',
                  variant: 'outline',
                  loading: summary.isFetching,
                  onClick: () => void summary.refetch(),
                  children: t('refresh')
                })
              ]
            })
          ]
        }),
        jsxs(Tabs, {
          value: tab,
          onValueChange: setTab,
          className: 'va-claims-tabs-root',
          children: [
            jsxs(TabsList, {
              className: 'va-claims-tabs-list',
              children: [
                jsx(TabsTrigger, { value: 'overview', children: t('tabOverview') }),
                jsx(TabsTrigger, { value: 'guide', children: t('tabGuide') })
              ]
            }),
            tab === 'overview'
              ? jsx(OverviewTab, { icn: icn.trim(), summary, t })
              : jsx(GuideTab, { t })
          ]
        })
      ]
    })
  })
}

export default {
  id: ID,
  name: 'VA Benefits',
  register(ctx) {
    CTX = ctx
    ctx.i18n?.register?.({ en: EN }, { redesign: { en: REDESIGN_EN } })

    let style = null
    if (typeof document !== 'undefined' && document.head) {
      style = document.createElement('style')
      style.textContent = CSS
      document.head.append(style)
    }

    ctx.onDispose(() => {
      if (style) style.remove()
      CTX = null
    })

    const label = ctx.i18n?.t ? ctx.i18n.t('title') : EN.title
    const openLabel = ctx.i18n?.t ? ctx.i18n.t('openCommand') : EN.openCommand

    ctx.registerMany([
      {
        id: 'page',
        area: ROUTES_AREA,
        data: { path: ROUTE },
        render: () => jsx(BenefitsPage, {})
      },
      {
        id: 'nav',
        area: SIDEBAR_NAV_AREA,
        data: { path: ROUTE, label, codicon: 'shield' }
      },
      {
        id: 'open',
        area: PALETTE_AREA,
        data: {
          id: 'va-claims.open',
          label: openLabel,
          keywords: ['va', 'veteran', 'benefits', 'claims', 'disability', 'gi bill', 'champva'],
          run: () => host.navigate(ROUTE)
        }
      }
    ])
  }
}
