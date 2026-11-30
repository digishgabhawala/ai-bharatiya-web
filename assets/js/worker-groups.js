// Worker groups and the donor's task history on /account (security Phase B).
// Groups: friends who let each other's machines run their tasks. Each member
// has two switches, both off on joining. Invite codes are shown once.
import { apiFetch, el, errorDetail } from '/assets/js/platform.js'

const GROUPS = '/api/queue/worker-groups'
const HISTORY = '/api/queue/worker-keys/history'
const EVENTS = { claimed: 'Started', completed: 'Finished', failed: 'Failed' }

const $ = (id) => document.getElementById(id)

function formatTime(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// --- history ---

function renderHistory(entries) {
  // Only well-formed rows; anything else is ignored rather than shown half-empty.
  const rows = (Array.isArray(entries) ? entries : []).filter(
    (row) => row && typeof row.event === 'string' && EVENTS[row.event] && typeof row.task_type === 'string',
  )
  $('worker-history-empty').hidden = rows.length > 0
  if (rows.length === 0) {
    $('worker-history-table').replaceChildren()
    return
  }
  const headings = ['When', 'Task', 'What happened', 'Machine']
  $('worker-history-table').replaceChildren(
    el(
      'table',
      { class: 'users-table' },
      el('thead', {}, el('tr', {}, ...headings.map((h) => el('th', { scope: 'col' }, h)))),
      el(
        'tbody',
        {},
        ...rows.map((row) =>
          el(
            'tr',
            {},
            el('td', {}, formatTime(row.created_at)),
            el('td', {}, el('code', {}, row.task_type)),
            el('td', {}, EVENTS[row.event]),
            el('td', {}, row.worker_id || ''),
          ),
        ),
      ),
    ),
  )
}

export async function startWorkerHistory() {
  try {
    const resp = await apiFetch(HISTORY)
    if (!resp.ok) return
    renderHistory(await resp.json())
  } catch {
    // The history is informational; the rest of the page keeps working.
  }
}

// --- groups ---

function showError(message) {
  $('worker-groups-alert').textContent = message
  $('worker-groups-alert').hidden = !message
}

async function call(path, init, failure) {
  showError('')
  try {
    const resp = await apiFetch(path, init)
    if (resp.status === 401) return null
    if (!resp.ok) {
      showError(await errorDetail(resp))
      return null
    }
    return resp.status === 204 ? {} : await resp.json()
  } catch {
    showError(failure)
    return null
  }
}

function switchRow(group, field, label) {
  const id = `${field}-${group.id}`
  const box = el('input', { type: 'checkbox', id })
  box.checked = Boolean(group[field])
  box.addEventListener('change', async () => {
    box.disabled = true
    const saved = await call(
      `${GROUPS}/${encodeURIComponent(group.id)}/me`,
      { method: 'PATCH', body: JSON.stringify({ [field]: box.checked }) },
      'Your choice could not be saved. Please try again.',
    )
    if (!saved) box.checked = !box.checked
    box.disabled = false
  })
  return el('div', { class: 'group-switch' }, box, el('label', { for: id }, label))
}

function confirmButton(label, question, confirmLabel, action) {
  const holder = el('div', { class: 'row-actions' })
  const show = (focus = false) => {
    const button = el('button', { class: 'button button-quiet button-small', type: 'button' }, label)
    button.addEventListener('click', () => {
      const yes = el('button', { class: 'button button-danger button-small', type: 'button' }, confirmLabel)
      const no = el('button', { class: 'button button-quiet button-small', type: 'button' }, 'Cancel')
      yes.addEventListener('click', () => {
        yes.disabled = true
        no.disabled = true
        action()
      })
      no.addEventListener('click', () => show(true))
      const group = el('div', { class: 'revoke-confirm', role: 'group', 'aria-label': question },
        el('span', {}, question), yes, no)
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') show(true)
      })
      holder.replaceChildren(group)
      no.focus()
    })
    holder.replaceChildren(button)
    if (focus) button.focus()
  }
  show()
  return holder
}

function memberList(group) {
  return el(
    'ul',
    { class: 'group-members' },
    ...group.members.map((member) => {
      const notes = [member.role === 'owner' ? 'owner' : null,
        member.share_tasks ? 'shares tasks' : null,
        member.serve_tasks ? 'serves tasks' : null].filter(Boolean)
      const item = el('li', {}, el('span', {}, member.email || 'A member'),
        notes.length ? el('span', { class: 'group-note' }, ` (${notes.join(', ')})`) : '')
      if (group.my_role === 'owner' && member.role !== 'owner') {
        item.append(confirmButton('Remove', `Remove ${member.email || 'this member'}?`, 'Yes, remove', async () => {
          await call(`${GROUPS}/${encodeURIComponent(group.id)}/members/${encodeURIComponent(member.user_id)}`,
            { method: 'DELETE' }, 'The member could not be removed. Please try again.')
          await loadGroups()
        }))
      }
      return item
    }),
  )
}

function groupCard(group) {
  const actions = el('div', { class: 'row-actions' })
  if (group.my_role === 'owner') {
    const invite = el('button', { class: 'button button-quiet button-small', type: 'button' }, 'Make invite code')
    invite.addEventListener('click', async () => {
      invite.disabled = true
      const created = await call(`${GROUPS}/${encodeURIComponent(group.id)}/invites`, { method: 'POST' },
        'The invite code could not be created. Please try again.')
      invite.disabled = false
      if (created?.code) {
        $('new-invite-value').textContent = created.code
        $('invite-status').textContent = ''
        $('new-invite').hidden = false
        $('copy-invite').focus()
      }
    })
    actions.append(invite)
  }
  const leaveLabel = group.my_role === 'owner' ? 'Delete group' : 'Leave group'
  const leaveQuestion = group.my_role === 'owner'
    ? `Delete ${group.name}? Everyone leaves it.`
    : `Leave ${group.name}?`
  actions.append(confirmButton(leaveLabel, leaveQuestion, `Yes, ${leaveLabel.toLowerCase()}`, async () => {
    await call(`${GROUPS}/${encodeURIComponent(group.id)}/me`, { method: 'DELETE' },
      'That did not work. Please try again.')
    await loadGroups()
  }))
  return el(
    'article',
    { class: 'group-card', 'aria-label': group.name },
    el('h3', {}, group.name),
    switchRow(group, 'share_tasks', "Let this group's machines run my tasks"),
    switchRow(group, 'serve_tasks', "Let my machines run this group's tasks"),
    memberList(group),
    actions,
  )
}

async function loadGroups() {
  const data = await call(GROUPS, {}, 'Your groups could not be loaded. Please try again shortly.')
  if (!data) return
  $('worker-groups-placement').hidden = data.placement === 'groups'
  const groups = Array.isArray(data.groups) ? data.groups : []
  $('worker-groups-empty').hidden = groups.length > 0
  $('worker-groups-list').replaceChildren(...groups.map(groupCard))
}

async function submitForm(event, inputId, buttonId, path, bodyKey, failure) {
  event.preventDefault()
  const input = $(inputId)
  const value = input.value.trim()
  if (!value || !input.checkValidity()) {
    input.reportValidity()
    return
  }
  $(buttonId).disabled = true
  const done = await call(path, { method: 'POST', body: JSON.stringify({ [bodyKey]: value }) }, failure)
  $(buttonId).disabled = false
  if (done) {
    input.value = ''
    await loadGroups()
  }
}

export async function startWorkerGroups() {
  $('worker-groups').hidden = false
  $('group-create-form').addEventListener('submit', (event) =>
    submitForm(event, 'group-name', 'group-create', GROUPS, 'name', 'The group could not be created. Please try again.'))
  $('group-join-form').addEventListener('submit', (event) =>
    submitForm(event, 'group-code', 'group-join', `${GROUPS}/join`, 'code', 'The code could not be used. Please try again.'))
  $('copy-invite').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('new-invite-value').textContent)
      $('invite-status').textContent = 'Code copied.'
    } catch {
      showError('Copying failed. Select the code and copy it by hand.')
    }
  })
  $('new-invite-done').addEventListener('click', () => {
    $('new-invite-value').textContent = ''
    $('new-invite').hidden = true
  })
  await loadGroups()
}
