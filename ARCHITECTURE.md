# Architecture

A static page with no backend. All state is in the browser: IndexedDB for entries, localStorage for
the draft, the language, the time of the last export and whether the browser agreed to keep the data.

```
src/
  main.ts       opens the diary and starts the app
  app.ts        session loop: lock screen, open diary, locked again
  contract.ts   types shared by all modules
  store.ts      IndexedDB, plain or encrypted rows, optimistic writes
  journal.ts    entries in memory, merging, change events
  autosave.ts   debounced saving of the page being written
  fuse.ts       the draft in localStorage, plain or encrypted
  vault.ts      key wrapping and entry encryption
  idle.ts       locks after a while without input
  archive.ts    zip and json export, validated import, merge rules
  search.ts     folding, matching, excerpts
  count.ts      word count, one per Chinese character
  date.ts       the logical day, date arithmetic
  router.ts     address hash to page and back
  env.ts        kind of device, small settings in localStorage
  dom.ts        builds elements, picks the first lines of an entry
  i18n.ts       every string on the page, in both languages
  update.ts     registers sw.js and decides when a new version takes over
  sw.js         offline cache, filled in by vite.config.ts
  views/        write page, list of days, password panel, lock screen
```

Views read and write entries through the journal, never through the store.

## Saving

```
input -> autosave.touch        writes the draft at once
      -> 500 ms, blur, hidden, leaving the page
      -> journal.save          does nothing if the text is unchanged
      -> store.put             fails if the row is not the version this window last saw
           ok     -> memory, draft cleared
           stale  -> read again, merge, write again
```

`updatedAt` doubles as the version of a row, so it always moves forward when the text changes, even
when the clock does not.

## Decisions

- One entry per day. The date is the key and the URL, and the day starts at 04:00.
- Dates are `YYYY-MM-DD` keys. `date.ts` moves them by calendar day, not by milliseconds, so daylight
  saving never skips or repeats one.
- The editor is a textarea, so input methods and undo are the browser's own.
- The textarea value is set once when a page opens. After that only a change to the same day from
  outside may touch it, and never while an input method is composing.
- A conflict keeps both texts with a divider. Import merges and never deletes.
- A failed write shows on the page, and the page stays open while it holds unsaved text.
- Every storage name starts with `daybook:`, because github.io projects share one origin.
