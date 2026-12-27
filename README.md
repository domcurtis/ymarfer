# Ymarfer Cymraeg

A small web app for practising translating English sentences into Welsh.

- Open `index.html` (or the GitHub Pages site) and type the Welsh translation.
- Every accepted translation is stored, and common spoken forms (dw i, dyn ni, dw i ddim…) are accepted.
- Progress is saved in the browser (local storage).

Files: `index.html`, `app.js`, `data.js` (the app and its sentences), `welsh_sentences.json` (the full sentence bank with source homework numbers).

## Releasing a change

Bump the version in `index.html` (the `?v=` on the three script tags and the footer text) whenever a JS file changes, so installed home-screen copies load the new files.
