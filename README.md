# daybook

A plain diary that runs in the browser.

[Run it yourself](#run-it-yourself) · [Encryption](SECURITY.md)

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/writing-dark.webp">
  <img src="docs/writing.webp" width="720" alt="Today's page">
</picture></p>

Every day has one page. The text is saved while you type, and below it is what you wrote on the same
date in earlier years. The diary is kept in the browser's own database, without an account.

It installs as an app and works offline. The interface is in English and Chinese and follows the
light or dark setting of your system.

## Writing

The page opens on today. <kbd>Alt</kbd>+<kbd>Up</kbd> goes back a day, <kbd>Alt</kbd>+<kbd>Down</kbd>
goes forward, and clicking the date opens a calendar.

The day changes at 04:00, so what you write after midnight still lands on the same page. The word
count takes Chinese, Japanese and Korean by the character.

## Searching

"All days" lists the entries by month. Search goes through all of the text and matches parts of
words, in Chinese as well. Several words find the days that have all of them, and a result opens its
day at the match.

## Password

You can set one at the bottom of "All days". Every entry is then encrypted with AES-256-GCM, and the
diary locks after 10 minutes without input.

You also get a recovery code, shown once. If the password and the code are both lost, the diary
cannot be opened.

## Export and import

Export saves a zip of text files that open in any editor:

```
daybook-2026-12-23.zip
├── daybook.json
└── entries
    ├── 2026-12-21.md
    ├── 2026-12-22.md
    └── 2026-12-23.md
```

`daybook.json` has the same entries with their timestamps, and import reads it back in. Import never
removes a day. If a day has different text on both sides, you get both with a line between them.

Clearing the browser's site data clears the diary too, so export now and then.

## Run it yourself

With Node 22.13 or newer:

```
git clone https://github.com/ShaoTH-C/daybook
cd daybook
npm install
npm run dev
```

Then open http://localhost:5173.

`npm run build` writes a static site to `dist/`, less than 50 kB gzipped. It works from any folder on
an https host.

The code is TypeScript without a framework. [ARCHITECTURE.md](ARCHITECTURE.md) has the modules and
what happens when a page is saved.

## License

[MIT](LICENSE)
