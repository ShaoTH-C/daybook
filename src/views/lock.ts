import { WrongKeyError } from '../contract'
import type { Vault, VaultHeader } from '../contract'
import { h } from '../dom'
import { t } from '../i18n'
import { unlock } from '../vault'
import { account, painted, passwordField } from './vault'

export function askPassword(
  root: HTMLElement,
  read: () => Promise<VaultHeader | undefined>,
  desktop: boolean,
): Promise<{ header: VaultHeader; vault: Vault } | null> {
  return new Promise(resolve => {
    const pass = passwordField('current', t.password, 'current-password')
    const go = h('button', { type: 'submit', class: 'main' }, t.open)
    const note = h('p', { class: 'bad', role: 'alert' })
    const form = h('form', { class: 'locked' }, h('h1', {}, t.locked), account(), pass.label, h('div', { class: 'acts' }, go), note)
    form.addEventListener('submit', e => {
      e.preventDefault()
      void (async () => {
        note.textContent = ''
        go.textContent = t.working
        go.disabled = true
        try {
          await painted()
          const header = await read()
          const vault = header && (await unlock(header, pass.input.value))
          root.replaceChildren()
          resolve(header && vault ? { header, vault } : null)
        } catch (err) {
          note.textContent = err instanceof WrongKeyError ? t.wrongTryCode : String(err)
          go.textContent = t.open
          go.disabled = false
          pass.input.select()
        }
      })()
    })
    root.replaceChildren(form)
    if (desktop) pass.input.focus()
  })
}
