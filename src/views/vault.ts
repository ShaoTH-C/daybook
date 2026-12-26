import { WrongKeyError } from '../contract'
import { h } from '../dom'
import { t } from '../i18n'
import type { Ctx } from './view'

const MIN = 8

// Argon2 blocks the page, let it paint first
export const painted = () => new Promise(r => setTimeout(r, 50))

export function passwordField(name: string, text: string, autocomplete: 'current-password' | 'new-password') {
  const input = h('input', { type: 'password', name, autocomplete, required: true })
  return { input, label: h('label', {}, text, input) }
}

// tells password managers which site on the origin this is
export const account = () =>
  h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'daybook', hidden: true })

const link = (text: string, onClick: () => void) => {
  const b = h('button', { type: 'button' }, text)
  b.addEventListener('click', onClick)
  return b
}

export function mountVault(
  box: HTMLElement,
  ctx: Ctx,
  page: { exportCopy(): Promise<void>; changed(): void },
): { render(): void; idle(): boolean } {
  const { vault } = ctx
  let panel: HTMLElement | null = null
  let msg: { text: string; bad?: boolean } | null = null

  function render() {
    if (panel) return
    if (!vault.available && !vault.on()) {
      box.replaceChildren()
      return
    }
    const damaged = vault.damaged()
    box.replaceChildren(
      h('p', {}, vault.on() ? t.sealedNow : t.plainNow),
      ...(damaged.length ? [h('p', { class: 'bad' }, t.damaged(damaged.join(', ')))] : []),
      h(
        'div',
        { class: 'acts' },
        ...(vault.on()
          ? [link(t.lockNow, () => void vault.lock()), link(t.changePass, change), link(t.turnOff, turnOff)]
          : [link(t.encrypt, setup)]),
      ),
      ...(msg ? [h('p', { class: msg.bad ? 'bad' : 'good', role: 'status' }, msg.text)] : []),
    )
  }

  function show(...kids: (Node | string)[]) {
    msg = null
    panel = h('div', { class: 'panel' }, ...kids)
    box.replaceChildren(panel)
    panel.querySelector<HTMLElement>('input:not([hidden])')?.focus()
  }

  function close(done?: string) {
    panel = null
    msg = done ? { text: done } : null
    render()
    page.changed()
  }

  function form(kids: (Node | string)[], submitText: string, run: () => Promise<void>) {
    const note = h('p', { class: 'bad', role: 'alert' })
    const go = h('button', { type: 'submit', class: 'main' }, submitText)
    const cancel = link(t.cancel, () => close())
    const f = h('form', {}, account(), ...kids, h('div', { class: 'acts' }, go, cancel), note)
    f.addEventListener('submit', e => {
      e.preventDefault()
      void (async () => {
        note.textContent = ''
        go.textContent = t.working
        go.disabled = cancel.disabled = true
        try {
          await painted()
          await run()
        } catch (err) {
          note.textContent =
            err instanceof WrongKeyError ? t.wrong : err instanceof Refused ? err.message : t.failed(String(err))
        }
        go.textContent = submitText
        go.disabled = cancel.disabled = false
      })()
    })
    return f
  }

  function newPassword(text: string) {
    const first = passwordField('new', text, 'new-password')
    const again = passwordField('again', t.repeat, 'new-password')
    return {
      labels: [first.label, again.label],
      value() {
        const v = first.input.value
        if ([...v].length < MIN) throw new Refused(t.tooShort)
        if (v !== again.input.value) throw new Refused(t.mismatch)
        return v
      },
    }
  }

  function setup() {
    const pass = newPassword(t.password)
    show(
      h('p', {}, t.noReset),
      h('div', { class: 'acts' }, link(t.exportFirst, () => void page.exportCopy())),
      form(pass.labels, t.next, async () => {
        const made = await vault.prepare(pass.value())
        show(
          h('p', {}, t.codeOnce),
          h('p', { class: 'code' }, ...made.code.split('-').map(g => h('span', {}, `${g} `))),
          form([], t.startEncrypt, async () => {
            await made.apply()
            close()
          }),
        )
      }),
    )
  }

  function change() {
    const old = passwordField('current', t.currentPassword, 'current-password')
    const pass = newPassword(t.newPassword)
    show(
      form([old.label, ...pass.labels], t.save, async () => {
        const next = pass.value()
        await vault.change(old.input.value, next)
        close(t.changed)
      }),
    )
  }

  function turnOff() {
    show(
      form([], t.turnOff, async () => {
        try {
          await vault.off()
        } catch (e) {
          throw e instanceof WrongKeyError ? new Refused(t.damaged(vault.damaged().join(', '))) : e
        }
        close()
      }),
    )
  }

  render()
  return { render, idle: () => panel === null }
}

class Refused extends Error {}
