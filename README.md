# Image Collector

Chrome extension for collecting images from a finite, mostly static page. Use the in-page overlay to mark a range, compare capture methods and collect images. Review and export local copies from the Library.

## Install in Chrome

[Download Image-Collector.zip](https://github.com/TheoYang-Sandbox/Image-Collector/blob/build/stable/Image-Collector.zip?raw=true) while signed into GitHub. Extract the ZIP where you want to keep the extension. It creates an `Image-Collector` folder. At `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing **manifest.json** and **background.js**.

**Missing or unreadable manifest?** If the folder contains `Update.bat`, you opened the installer. Run **Stable.bat** and select the extension folder it prints, normally `%LOCALAPPDATA%\Page Image Collector\Extension`. GitHub's source download also needs a build before Chrome can load it.

## Windows updater for the 2.0 beta

1. [Download Updater.zip](https://github.com/TheoYang-Sandbox/Image-Collector/blob/build/stable/Updater.zip?raw=true) while signed into GitHub. Review the scripts in [updater](updater/). If Windows blocks the unsigned files, use **Properties → Unblock** on the trusted ZIP before extracting it. Keep the extracted updater separate from the extension.
2. Open **Stable.bat** for a new install from main. If you already loaded the unpacked 2.x beta, open **Use existing folder.bat** instead and enter the exact extension directory. Use a dedicated folder without extra files. The updater offers GitHub CLI installation via winget and browser sign-in for private repository access.
3. For a new install, go to `chrome://extensions`, enable Developer mode and **Load unpacked** from `%LOCALAPPDATA%\Page Image Collector\Extension`. Pin the extension. Chrome stores collections and settings by extension ID and profile. Keep the same path, installation and browser profile.
4. For later builds, finish any capture, close Library, open **Update.bat**, then click **Reload** on the extension and refresh open source pages. No Node.js or repository checkout is needed on the Windows machine.

**Development.bat** (default channel) follows tested beta builds from `rebuild/v2`. **Stable.bat** follows `main`. **Update.bat** remembers your channel. A failed download leaves the current build in place. **Rollback.bat** swaps the current and previous files offline, including their channel selection. It cannot reverse browser database migrations. Export important collections separately.

If building from source, load `dist/` after `npm run build`. For 1.x upgrades, keep the old extension folder and export existing collections before removing it. This beta uses separate storage and has no 1.x importer or recorder.

## Collect a page

Pin Page Image Collector. Open an ordinary HTTP or HTTPS page and click the extension. On restricted pages, open the library from the extension options.

- **Scan page** prepares the page by scrolling down, sweeping scrollable panels and checking the page back to the top. It indexes the resulting document and restores the initial scroll position. Scanning is automatic on the first Assess or Capture. Rescan after a substantial layout or content change.
- **Range** takes two clicks with scrolling between them. Drag a flag to adjust it. Escape after placing the first flag keeps only the start. A candidate's vertical centre determines inclusion. **Container** limits the scope to the clicked element and its descendants. Use a gallery's padding to target the group.
- **Select** outlines candidates after a scan. Click an element to exclude or restore its image occurrences. Escape returns to navigation. **Clear scope** removes flags, container limits and exclusions. Rescanning clears individual exclusions.
- **Strategies** enables and reorders methods. Choose 5, 24 or all candidates for assessment. **Save for this site** remembers priorities, toggles and highlights for this origin. Changes otherwise last until the overlay closes.
- **Assess** tries applicable enabled methods separately. It holds sample previews and results in memory. It does not create collections, store images or save a profile. It can trigger network requests and screenshots. **Apply priority** orders methods by additional successes in the sample. Check the previews before applying it. A decoded file can still be a placeholder.
- **Capture** uses the selected collection or creates *My collection*. Use **＋** for a new name. Keep the tab active and avoid scrolling during capture. Green outlines mark saves and red outlines mark gaps. **Stop** or Escape cancels after the current operation. Click the extension again to dismiss.
- **Retry gaps** continues the most recent capture in this collection for this exact page URL. Return to the same page and rescan if needed. The original positions, labels and source identifiers must still match. Retry before starting another capture on that page. Manual areas cannot be reconstructed automatically.
- **Area** saves a single visible rectangle directly. Anything visible inside it can be included.

## Library

Each collection preserves page captures in chronological order. Within each capture the sequence follows visual order, including nested panel groups. Each occurrence is independent. Exact duplicate bytes share a single asset. **Collapse duplicates** groups identical files visually. The card actions affect the displayed occurrence. Expand the group to manage every copy.

**Export included** writes all included saved images in sequence, regardless of the current filter or collapse setting. Tick checkboxes for **Export selected**. **Select matching** selects representatives when collapsed. Unresolved items stay in the Library for inspection and are excluded from ZIP counts. Click a card to see its source and failed attempts. **Remove** is reversible. Deleting a collection removes unreferenced bytes permanently. Keep independent backups.

## Methods and limits

| Method | Behaviour |
| --- | --- |
| Embedded, SVG, canvas | Read data and blob URLs, serialize inline SVG or encode a readable canvas as PNG. SVG can reference external resources. |
| Largest declared variant | Optional. Tries linked and responsive alternatives with compatible dimensions. Check for changed crops. |
| Same-origin cache | Checks eligible cached responses with no network fallback for that request. |
| Page archive | Experimental and off by default. Enable access in Library, then enable the method in Strategies. Reads matching base64 image parts from temporary MHTML, up to 128 MiB. |
| Original file and page request | Try an extension request without credentials and a page-origin request with same-origin credentials, subject to browser policy. |
| Decoded pixels | Encode loaded readable pixels as PNG. Animation and metadata may be lost. |
| Viewport and stitched crops | Use the active tab at display resolution, reusing a stable viewport across crops. Stitched crops scroll both axes of the page and nested panels to assemble images larger than the visible area. Unreachable tiles leave the image unresolved. |

Discovery includes accessible image elements, responsive and lazy sources, posters, CSS image URLs and pseudo-elements, SVGs, canvas, open shadow roots and same-origin frames. Source alternatives belong to their displayed occurrence. There is no size or decorative-image filter. Cross-origin frame internals, closed roots, virtual lists, infinite feeds, late mutations and sites requiring interaction can leave gaps. Overlap checks sample visible points and cannot detect every obstruction. Uniform samples are flagged, not discarded.

Files are limited to 32 MiB each. Generated pixel and screenshot canvases have a 24 megapixel and 16,384 pixel side limit. ZIP export allows 512 MiB of saved bytes and up to 65,535 entries. Browser memory and local disk can impose lower limits.

## Privacy and access

The toolbar injects the overlay only on demand. HTTP and HTTPS host access supports cross-origin original-file requests. Active tab and scripting permissions support inspection and screenshots. Local storage keeps preferences and IndexedDB stores collections, page addresses, diagnostics and bytes. Optional page archive access can expose private tab content to the extension and can cause the browser to reload resources. There is no analytics or upload service. Logs can contain private URLs. Treat captured files, especially SVG, as untrusted.

## Development

Use Node 22.14+ and npm. Run `npm ci`, then `npm run build`. Use `npm run format` and `npm run lint` for Biome. `npm test` builds and runs the unit and Chromium suites. Set `CHROME_PATH` if Chromium is outside `/usr/bin/chromium`. For targeted checks use `node --test tests/core.test.mjs` or rebuild and run `node --test --test-name-pattern="range" tests/browser.test.mjs`. `npm run package` produces `image-collector.zip`.

| Module | Responsibility |
| --- | --- |
| `src/discovery` | Scrolling, source extraction, positions and anchors |
| `src/overlay`, `src/content.ts` | Isolated UI, scope selection and job lifecycle |
| `src/core` | Model, limits, ordering, sampling and typed message protocol |
| `src/capture` | Methods, screenshot safety, verification, recommendations and retry |
| `src/background.ts` | Toolbar injection, sender checks, privileged API calls and storage commands |
| `src/storage`, `src/library.ts` | Versioned records, atomic checkpoints, review and export |

Add a method to the labels, strategy registry and tests. Keep the assessment path free of persistence. Make schema changes through IndexedDB version upgrades. Tests cover real rendering, decoding, storage and export using bridged Chrome APIs. Before a stable release test the unpacked extension in Chrome, including host and archive permissions, screenshots, worker restarts, and export after closing the source tab.

## Publishing updates

The [workflow](.github/workflows/collector.yml) checks lint, core tests, packaging and Windows PowerShell install/rollback tests. A separate job with contents write access publishes `Image-Collector.zip`, `build.json` and `Updater.zip` to `build/development` or `build/stable`. These branches are the updater's trust boundary. Limit write access to trusted maintainers. SHA-256 checks transfer integrity. The updater never executes the downloaded extension or replaces its own scripts.

To reproduce the development package from a clean checkout after `npm ci`, run `npm run package`, `node tools/channel.mjs development`, then `powershell -NoProfile -File tests/updater.ps1` (or use `pwsh`). Maintainers can publish a verified build from the latest pushed commit with `bash tools/publish.sh development`. Use `stable` for main. Keep the extension file list in `updater/Install.ps1` in sync with packaging. Changes to the updater itself require a fresh updater download.

## Changes in 2.0 beta 2

**Stitched crops** now handles images that fit the browser window but overflow a smaller scrolling panel. Keep the tab active while it works. If a previous capture missed images, enable **Stitched crops** in **Strategies** and use **Retry gaps** on the same page and collection. Fixed obstructions, scroll snapping, unsupported transforms or permanently clipped content may still prevent a complete screenshot.

## Changes in 2.0 beta 1

Clean TypeScript rebuild with an in-page overlay, independent discovery and capture, site profiles, temporary assessments, recoverable collection entries, shared assets and ordered ZIP export. Recorder automation and automatic filtering are deferred. ZIP is the only archive output in this beta.
