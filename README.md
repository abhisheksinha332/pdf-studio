# PDF Studio

A browser-only PDF editor built with React, TypeScript and Vite. Open a PDF, draw, highlight,
type, sign, manage pages and export a real PDF. Files never leave your device: there is no
backend, and the production build's Content Security Policy blocks connections to other origins.

## Prerequisites

- Node.js 24 or newer
- npm

## Install and run

```bash
npm install
npm run dev        # development server, http://localhost:5173
npm run build      # type-check and production build into dist/
npm run preview    # serve the production build
```

`predev` and `prebuild` copy the PDF.js character maps, fonts and decoders into `public/pdfjs/`.

## Android APK

The Android app packages the same React editor locally with Capacitor. PDFs are opened with the
Android file picker. Save, Download and compressed PDF exports open the Android share sheet so a
PDF can be saved to device storage or sent to another app.

Install Android Studio with Android SDK Platform 37 and JDK 21, then run:

```bash
npm ci
npm run android:apk
```

The debug APK is written locally to `android/app/build/outputs/apk/debug/PDF Studio.apk` after
generating it with the command above. To download a published build, use
[Download the latest Android APK](https://github.com/abhisheksinha332/pdf-studio/releases/download/latest/PDF%20Studio.apk).
The first successful build on `master` creates the `latest` release; subsequent builds replace its
APK. Publishing another GitHub Release also attaches the APK to that release. Android Studio can
open the generated `android/` project. The debug APK is for local installation and testing; a
signed release build is needed for store distribution.

## Checks and tests

```bash
npm run typecheck
npm run lint
npm test                          # Vitest: unit, component and export integration tests
npx playwright install chromium   # once
npm run test:e2e                  # builds, then runs the browser journeys
```

To use an installed browser instead, set `PW_CHANNEL` to `msedge` or `chrome`.

## Features

- Open by picker or drag and drop, create blank documents, password prompt for protected files
- Continuous or single-page view, thumbnails, zoom, fit width or page, panning, fullscreen
- Pencil, highlighter, eraser (partial or whole stroke), text boxes, sticky notes, comments
- Text highlight, underline and strikethrough on the PDF's own text; text selection and copy
- Rectangle, circle, ellipse, line, arrow, images, and drawn, typed or uploaded signatures
- Select, multi-select, move, resize, rotate, duplicate, copy and paste, delete
- Add, delete, duplicate, rotate and reorder pages; export all or selected pages
- Undo and redo, auto-save, recent documents, light and dark themes
- Compress PDF at three levels, with preview and actual file sizes

A signature here is a picture. It is **not** a cryptographic digital signature.

## Keyboard shortcuts

Use Command instead of Ctrl on macOS.

| Shortcut                  | Action                           |
| ------------------------- | -------------------------------- |
| Ctrl+O                    | Open                             |
| Ctrl+S / Ctrl+Shift+S     | Save / Save As                   |
| Ctrl+P                    | Print                            |
| Ctrl+Z                    | Undo                             |
| Ctrl+Y or Ctrl+Shift+Z    | Redo                             |
| Ctrl+C / Ctrl+V           | Copy / paste annotations         |
| Ctrl+A                    | Select annotations on the page   |
| Delete                    | Delete selection                 |
| Escape                    | Clear selection, back to Select  |
| + / -                     | Zoom (also Ctrl + mouse wheel)   |
| Ctrl+Enter or Escape      | Finish typing                    |

## Architecture

```
src/
  app/          shell and error boundary
  components/   layout, sidebar, editor, properties, dialogs
  features/     pdf, annotations, text, history, autosave, export, signatures, compress
  services/     workflows: open, restore, save, export, selection actions
  stores/       Zustand: document and history, tools and view, save status
  utils/        coordinate conversion and geometry
  types/        shared types
```

| Library                        | Responsibility                                   |
| ------------------------------ | ------------------------------------------------ |
| `pdfjs-dist` (legacy build)    | Render pages, text layer, passwords              |
| `konva` / `react-konva`        | Interactive annotation objects                   |
| `pdf-lib`, `@pdf-lib/fontkit`  | Write the exported PDF, embed Unicode fonts      |
| `zustand`                      | State                                            |
| `dexie`                        | IndexedDB sessions and saved signatures          |
| `@jsquash/jpeg`, `fflate`        | Image and stream compression                     |
| `dejavu-fonts-ttf`             | The same fonts on screen and in the export       |

**Rendering.** Each page is a PDF.js canvas, an optional text layer and a Konva stage. Only pages
near the viewport are mounted. An edit re-renders only its own page's annotations.

**Coordinates.** Annotations are stored in PDF units on the *unrotated* page (top-left origin).
Zoom, rotation and screen density never change stored values. All conversions are in
`src/utils/coordinates.ts`.

**History.** Each command stores the previous immutable document; unchanged pages are shared.
A drag, stroke or erase gesture is one step, and rapid slider changes are merged. The limit
is 200 steps.

## Auto-save

- Changes are written to IndexedDB after 1 second of inactivity, and immediately when the tab is
  hidden or closed. The original PDF is stored once per document.
- Status shows *Unsaved changes*, *Saving…*, *All changes saved* or *Save failed* (with Retry).
- The last document is restored on reload. Others are listed on the start screen
  (**More options → Close and show recent documents**).
- Stored data is validated on load. If it is damaged, the original PDF can still be downloaded
  from the start screen.
- Undo history is not kept across reloads.

**Auto-save does not change the file on your disk.** Use:

- **Save**: writes the edited PDF to the file you opened or chose. This needs the File System
  Access API (Chrome, Edge) and your permission. Elsewhere a copy is downloaded.
- **Save As / Download**: creates a new file.

## Export behaviour

The original pages and their content are kept; pages are never turned into screenshots.

| Object                                              | In the exported PDF        |
| --------------------------------------------------- | -------------------------- |
| Pencil, freehand highlighter                        | `Ink` annotation           |
| Line, arrow                                         | `Line` annotation          |
| Rectangle, circle, ellipse                          | `Square` / `Circle`        |
| Text highlight, underline, strikethrough            | Text markup annotations    |
| Comment                                             | `Text` annotation          |
| Sticky note                                         | `FreeText` annotation      |
| Text boxes, images, signatures                      | Flattened into the page    |
| Shapes or notes rotated by other than 90° multiples | Flattened into the page    |

Other PDF viewers can edit the real annotations. Reopening an exported file in PDF Studio shows
them as part of the page; they are not editable objects again. To keep editing, reopen the
document from the recent list.

Deleted or unselected pages are removed from the exported file, not merely hidden.

## Compress PDF

**Compress PDF** in the toolbar makes a smaller copy of the document, including your edits. It runs
in a Web Worker on your device; there is no backend. The open document and its undo history are not
changed. An unedited document is compressed from the file you opened; an edited one is compressed
from the same PDF that **Download** would produce, and the reduction is measured against that.

| Level            | Images downsampled above | JPEG quality | Lossless photos become JPEG |
| ---------------- | ------------------------ | ------------ | --------------------------- |
| Low              | 300 DPI                  | 90           | No                          |
| Medium (default) | 150 DPI                  | 78           | Yes                         |
| High             | 110 DPI                  | 60           | Yes                         |

The settings are in `src/features/compress/levels.ts`. Results depend entirely on the file: image-heavy
PDFs can shrink a lot, while text-only or already optimised PDFs may not shrink at all. In that case
the dialog says so and offers no download.

**Engine.** `pdf-lib` edits the PDF's objects in place (pages are never rasterised), MozJPEG
(`@jsquash/jpeg`, WebAssembly) recompresses images, and `fflate` handles lossless streams.
Ghostscript and MuPDF were not used because of their AGPL licence; qpdf cannot downsample images.

Done at every level:

- Removal of unreferenced objects, thumbnails and editor private data
- Merging of identical images, forms, font programs and colour profiles
- Lossless recompression of streams, and compressed object streams
- Downsampling by the largest size each image is actually drawn at; aspect ratio is kept
- Soft masks (transparency) stay lossless; line art and screenshots are not converted to JPEG
- Medium and High also remove XMP metadata attached to pages and images (document metadata stays)

Before a result is offered, PDF.js reopens it and compares page count, page sizes, rotation, text
and annotations with the input. A mismatch discards it. This does not compare pixels, so check the
preview, especially after High.

Not done:

- CMYK, indexed, spot-colour, 1-bit, JPEG 2000, JBIG2, fax and colour-keyed images are left as they are
- Images used in patterns, soft-mask groups or Type 3 fonts are not downsampled
- Inline images are not recompressed, and existing fonts are not subset or removed
- Encrypted and password-protected PDFs cannot be compressed
- Compression invalidates digital signatures (the dialog warns) and removes "fast web view"
  linearisation
- PDF/A or PDF/UA conformance of the output is not checked
- The file is held in memory several times over while compressing, so very large files may fail

## Browser compatibility

The automated browser tests run only in Chromium. Current Edge and Chrome are the intended
targets. Firefox and Safari have not been tested. Touch and stylus input use pointer events but
have not been tried on real devices; pressure is ignored.

## Known limitations

- **Existing PDF text and graphics cannot be edited or erased.** Neither PDF.js nor pdf-lib can
  do this reliably, and covering text with white boxes would leave it in the file. Real content
  editing would be a separate module next to `features/annotations`, applied during export.
- **Encrypted PDFs** (including ones that only restrict permissions) can be viewed and
  annotated, but not saved, exported or printed with edits, because pdf-lib cannot decrypt them.
- **Fonts** cover Latin, Greek, Cyrillic and many symbols. CJK and Indic scripts are not
  supported; unsupported characters become `?` with a warning. Right-to-left and complex-script
  layout is untested.
- Form filling and XFA forms are not supported. Form field values belonging to deleted pages may
  remain inside the exported file.
- Links or bookmarks that pointed to a deleted page stop working.
- Opening the same document in two tabs is not coordinated; the last write wins.
- The whole file is held in memory. A 60-page text document has been tried; very large or
  image-heavy files may be slow or exceed browser memory or storage limits.
- Printing uses the browser's PDF viewer; if it cannot be scripted, the PDF opens in a new tab.
- Clearing site data deletes all stored sessions. IndexedDB content is not encrypted.
  Passwords are never stored.
