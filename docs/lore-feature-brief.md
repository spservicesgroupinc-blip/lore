# Lore feature brief

## Product overview

Lore is an AI-assisted authoring and publishing-preparation workspace for independent authors. It turns story notes, recordings, and reference images into either a chapter-based manuscript or an illustrated children’s picture book. Authors can revise the writing, generate artwork, listen to narration, and export books as documents, print layouts, or narrated videos. A personal library preserves work in progress, and a Character Vault gives picture-book authors a way to reuse the same cast across books.

**Scope.** This brief describes the Lore checkout at commit `3bd194c`. It defines the behavior a new interface should support and includes proposed improvements for the rebuild. The findings come from the local source and existing tests. Live AI, Drive sync, browser device behavior, and publishing acceptance were outside this review.

## 1. Entry points and project library

| Entry point | What the author supplies | What Lore creates |
| --- | --- | --- |
| New manuscript | Source material, writing style, optional instructions and byline | Editable book outline, followed by chapter drafts when requested |
| New picture book | Story material, optional characters, story length and illustration settings | Storyboard, front cover, and individual page illustrations in one build |
| Plan with AI | A premise and answers to any follow-up questions | A plan to approve, followed by manuscript drafts or an editable picture-book storyboard |
| Market research | E-book or children’s book category | AI-generated niche and audience ideas, with a way to seed a new project |
| Create sequel | An existing manuscript or picture book | A new project with series metadata and prior-story context |
| Import backup | A Lore project JSON file | A separate editable project in the library |

- The library opens and renames projects, exposes previews and exports when available, downloads project JSON, and deletes projects with confirmation. It surfaces active picture-book builds and shows book-type filters and search when there are at least four projects.
- A manuscript sequel gets the previous title, synopsis, and chapter summaries as source material. A picture-book sequel carries prior story beats, book settings, and independent copies of the cast’s references and outfits. The author starts a new story and the picture-book dedication is cleared.
- A JSON project backup can preserve in-progress writing, artwork, and book-level character snapshots. Import keeps a valid unique ID, or creates a fresh one if the imported ID is missing or already in the library. The imported book keeps its editable content and drops the transient creation and build state.

Source references [App entry points and project lifecycle](../App.tsx), [Library actions](../components/Dashboard.tsx).

## 2. Source material shared by both book types

- Authors can write or paste multiple notes, record from a microphone, upload audio, and attach reference images. They can review, edit, or remove notes and see whether audio is processing or needs a retry.
- The recording flow supports pause, resume, microphone selection where supported, a live waveform, and playback. Long recordings can be processed in segments. Silent or unintelligible audio has a separate failure state.
- Audio supports a verbatim transcript and an AI-polished book note. The original transcript can be preserved alongside the text used for generation. Reference images can inform the story or illustrations, depending on the workflow.
- Generation needs usable source material. The picture-book flow also waits for materials still processing. Typed or pasted text is the primary route for manuscript material supplied as text. The file inputs on this screen accept audio and images; the separate import action accepts Lore JSON project backups.

Source references [Source capture and processing](../components/SourceInput.tsx), [AI input preparation](../services/ai.ts).

## 3. Manuscript workflow

1. **Collect material.** Add sources, set the byline and AI writing model, and choose a style such as standard, literary, humorous, technical, simple, or sarcastic. Optional writing instructions can guide topics, pacing, and omissions.
2. **Generate and edit the outline.** Lore proposes a title, synopsis, and numbered chapter entries with summaries. The author can edit the book details, add or remove chapters, change chapter titles and summaries, and generate a front cover. Chapter records are reconciled when the outline changes so the book and its exports follow the current outline.
3. **Write by chapter or in a batch.** Lore drafts from the outline, source material, and writing style. Chapters have unwritten, writing, retry, and completed states. Batch writing targets missing or failed chapters and preserves usable work. Chapter errors stay visible, and serious provider errors can pause a batch.
4. **Revise and read.** Authors can read rendered Markdown, edit the chapter text, and ask AI to refine the edit using a specific instruction. A pending manual edit can be saved or discarded before leaving. The reader also supports chapter illustrations and generated read-aloud narration.
5. **Export.** Once at least one eligible chapter is available, PDF, DOCX, and Google Docs can export the completed chapters in outline order. Lore labels incomplete output as a draft. The reader also links to the video studio.

Source references [Manuscript editor](../components/ProjectEditor.tsx), [Outline editor](../components/OutlineBuilder.tsx), [Chapter reader and tools](../components/BookReader.tsx), [Draft readiness](../services/manuscript.ts).

## 4. Picture-book workflow

### Guided creation

1. Add the story premise, scenes, details, or other source material.
2. Create a character from a name and description, pick saved characters from the vault, or continue with the story material alone. A newly described character can also be saved to the vault.
3. Choose 12, 16, 24, or 32 illustrated story pages in the guided flow and choose an art style such as watercolor, gouache, sculpted 3D, ink wash, or paper collage. Available reader ages are 0–3, 3–5, and 5–8. Story modes include rhyming, bedtime, silly, adventure, and educational. The full editor also exposes options such as custom art direction, dedication, typography, and print settings.
4. Review the source material, cast, and book settings. Start a build that writes the storyboard, generates the front cover, and illustrates each story page.

Lore saves the storyboard, cover, and page art as they are produced. The author can return to the library while the open app works. When a build needs attention, the author can open the draft or retry the missing work. The build runs in the browser and the saved state supports recovery when the app reopens. The picture-book proof becomes available when the cover and every story page have artwork and story text.

### Storyboard and illustration studio

- Each storyboard page has story text, an illustration prompt, cast assignments, a layout, and optional outfit overrides. Authors can insert, delete, reorder, and edit pages. In-app read-aloud and video narration use the story text.
- Authors can generate or regenerate a front cover, illustrate one page, or generate art for all missing pages. They can refine text, change the illustration direction, or use a targeted character fix that receives the current page and character reference images. Character fixes can be reverted one step.
- The default story layout uses full-page art and readable story text over the image, with top and bottom placement supported. Explicit facing spreads and framed layouts are also supported. Book-wide controls include font family, size, color, text backdrop, trim, bleed, and preview guides. The trim options in this checkout are 8.5 × 8.5, 8 × 10, 8.5 × 11, and 8.25 × 6 inches.
- The full-screen proof reader can page forward or back, jump to a page, open an editable story page, and narrate the story. The proof renders the generated PDFs, and its standard interior download uses the same prepared document. The front cover is a separate file. Story-page count and print-interior count are different because facing layouts, front matter, and end matter affect pagination.

Source references [Guided creation](../components/PictureBookCreation.tsx), [Build and retry](../services/pictureBookBuild.ts), [Storyboard](../components/KidsStoryboardBuilder.tsx), [Studio](../components/KidsBookStudio.tsx), [Reader](../components/PictureBookReader.tsx), [PDF proof](../services/pictureBookProof.ts), [Print and story settings](../services/kidsPresets.ts).

## 5. Character Vault and series continuity

- A reusable character includes a name, role, optional series tag, illustration style, and a structured visual profile. The profile captures build and scale, face, markings, colors, signature details, and rules for what should stay consistent.
- An author can describe a character or attach up to three photos, use AI to draft the visual profile, and edit the result. Characters can have multiple named outfits.
- The builder can generate a three-view reference sheet with front, three-quarter, and back views. Authors can request a tweak, undo the last tweak, and save as a draft or lock the design once it has a reference sheet. The vault supports search and status filters, editing, duplication, unlocking, and deletion.
- A book takes a snapshot of the character. A page selects which characters appear and can choose an outfit different from the book default. Generation uses the reference sheets, photo references, and visual details where available to guide appearances across pages. This is an instruction to the image model, so consistency can still need correction.

Source references [Character Vault](../components/CharacterVaultView.tsx), [Character builder](../components/CharacterBuilderModal.tsx), [Book snapshots and reference selection](../services/characterVault.ts).

## 6. Book Agent and market research

**Book Agent.** Authors describe the book in chat. The agent can ask follow-up questions and offer suggested replies. It turns the conversation into a structured plan with the format, premise, audience, tone, length, source notes, and applicable production settings. The author approves the plan before generation. For a manuscript, the agent creates the outline and writes chapters, saving progress along the way. For a picture book, it creates the editable storyboard and leaves cover and illustration production to the picture-book editor.

**Market research.** An author chooses e-book or children’s book research. Lore requests web-assisted AI research and displays the returned niches, target audiences, inferred sales potential, pitch ideas, writing instructions, and source links when available. Selecting an idea prepopulates a new project. The sales-potential descriptions reflect the generated research response.

Source references [Book Agent](../components/BookAgentChat.tsx), [Build dispatch](../App.tsx), [Research and generation endpoints](../server/app.ts), [Trend-to-project flow](../components/Dashboard.tsx).

## 7. Export, narration, and video

| Output | Manuscript | Picture book |
| --- | --- | --- |
| PDF | Manuscript layout with completed chapters | Trim- and bleed-aware print interior, with a separate padded 24-page option for eligible short books |
| DOCX | Editable manuscript document | Editable story and available illustrations |
| Google Docs | Native Google Doc with manuscript text | Native Google Doc with story text and written illustration briefs |
| Cover files | Cover artwork can appear in manuscript exports | Separate front-cover PNG and PDF |
| Video | Title and ending cards plus scenes derived from chapters | Title and ending cards plus scenes derived from illustrated story pages |
| Project JSON | Editable project backup | Editable project backup with the picture-book data |

- Picture-book draft exports can contain missing art or text. The interior can be complete before a cover is present. Cover export requires cover art, and the full proof reader has its own higher readiness threshold.
- Narration is generated from chapter or page text using a voice setting. Picture-book narration can advance through story pages. Playback and generation are separate actions from document export.
- The video studio uses book artwork and chapter excerpts or page text to build scenes. Authors can preview the timeline, choose 16:9, 9:16, or 1:1, generate narration per scene or in a batch, and adjust captions, duration, camera movement, transitions, particles, and music. The browser renders the video and chooses a supported format, preferring MP4 and falling back to WebM. Video scene edits are held in the studio session. The finished file can be downloaded and backed up to Drive when supported.
- The Exports area lists files recorded by the cloud backend, with type filtering, refresh, open, download where available, and delete. Many local downloads also attempt a Drive backup. The current binary backup path caps files at about 45 MB, so a large video can download locally without appearing in Drive. The publishing workflow ends with files the author can take to a publisher or retailer.

Source references [Formats and readiness messages](../components/BookExportSheet.tsx), [Picture-book document generation](../services/kidsExport.ts), [Movie studio](../components/CartoonMovieStudio.tsx), [Video engine](../services/bookVideoEngine.ts), [Cloud exports](../services/cloud.ts).

## 8. Accounts, storage, and AI settings

| Area | Current behavior to account for |
| --- | --- |
| Account | Authors sign up and sign in with an app username and password. Full name is required at sign-up. Pen name and email are optional. The default byline prefers the pen name, then full name, and a book can use a different byline. |
| Local workspace | Account-scoped IndexedDB stores books, characters, and cached export records. The app loads saved projects and merges cloud and local entries by ID and modification time. This operates at the whole-record level, with local data winning timestamp ties during hydration. |
| Cloud workspace | Google Apps Script handles accounts and sync, stores account data in Google Sheets and per-account folders in Google Drive, and creates Google Docs. Books, characters, exports, and applicable settings have their own storage and sync paths. Larger files can be transferred in chunks. |
| AI gateway | React issues task-specific requests to an Express API. The server uses OpenRouter for planning, research, transcription, writing, editing, artwork, and speech. Model availability and compatible fallback are handled centrally. Credentials for OpenRouter are configured on the server. |
| Preferences and usage | Authors can choose separate models for writing, editing, images, transcription, and speech, or select a preset profile. Free Drafting can use free writing and editing models while media tasks use paid presets. Usage shows session and cumulative cost and tokens where reported or estimated. |
| Install and appearance | The web app is installable as a PWA, indicates when the device is offline, supports system, light, and dark appearance, and offers an explicit prompt before applying a web app update. |

The source data model centers on `BookProject`, with shared sources, outline, byline, voice, and series fields. A manuscript adds chapter records. A picture book adds print settings, character snapshots, ordered pages, and a build state. Vault characters and cloud export records have independent IDs. Keeping these relationships separate from navigation state lets the new interface present the same book through different editing and reading surfaces.

Source references [Data model](../types.ts), [Local storage](../services/storage.ts), [Cloud client](../services/cloud.ts), [Apps Script backend](../backend_script.gs), [AI routing](../server/openrouter.ts), [Model presets](../services/models.ts), [Usage accounting](../services/pricing.ts), [PWA configuration](../vite.config.ts).

## 9. Proposed improvements for the rebuild

A project-centered workspace gives the redesign a different structure. On a wide screen, keep the chapter or page navigator beside the current work and give the preview its own full-screen mode. On a phone, give the current editing task the full screen and provide one-tap access to the project navigator and generation queue. Use a shared project home for both book types, with writing controls for manuscripts and a storyboard and artwork workspace for picture books. Let authors return to the same chapter or page from the library, build status, or preview.

| Priority | Improvement | How it changes the experience |
| --- | --- | --- |
| First release | Use one project workspace with a visible next action | Give each book a home that shows the last edited chapter or page, the next missing task, and direct access to materials, content, preview, and export. The visual layout and navigation can be designed from scratch for phone and desktop. |
| First release | Offer a review-first picture-book build | Show the outline or storyboard and one sample illustration before commissioning the whole book. Keep the current one-click build available for authors who want speed. Allow the author to approve the cast and visual direction before spending on the remaining pages. |
| First release | Add a durable job queue and generation history | Move long-running jobs to server-managed execution so they can continue when the app closes. Show which step is queued, active, failed, or saved. Let the author pause, cancel, or retry only missing work, and retain the previous accepted text or art when regenerating. |
| First release | Make export readiness actionable | Replace generic draft status with a clickable list of the exact chapters, pages, or assets that need attention. Preview the exact selected template, including padded interiors, and present physical page count, trim, and bleed before download. Show file download and cloud backup status independently. |
| Next | Make character consistency easier to inspect | Let the author compare an illustration side by side with the active reference and outfit. Add explicit character-version updates for individual books while keeping old snapshots stable. Preserve a short art history so fixes can be compared and undone. |
| Next | Make model and cost decisions understandable | Put cost and capability information next to large operations, show the model actually used when a fallback occurs, and keep task-specific model selection in advanced settings. Show research citations with dates and distinguish sourced findings from generated ideas. |
| Later | Make video projects reopenable | Save scene edits, narration state, and output settings with the book. Let authors reopen a cut, refresh scenes affected by changes to the story, and export the same cut to multiple aspect ratios. |

## 10. Acceptance scenarios for the new interface

1. **Manuscript recovery.** Start with mixed sources, edit the outline, generate a batch with one failed chapter, reopen it, and retry that chapter. Confirm previously completed prose stays intact and the draft export contains only eligible chapters in the correct order.
2. **Picture-book recovery.** Start with a saved character and three reference materials, generate a picture book, and interrupt cover or page generation. Reopen and confirm completed assets stay in place, the missing work can be retried, and the full proof unlocks when the required assets exist.
3. **Proof fidelity.** Put long story text on a full-page illustration and add a facing spread. Compare the proof and downloaded interior for matching pagination, crop, text placement, and typography. Download cover and interior independently.
4. **Character continuity.** Use a vault character with two outfits, override the outfit on one page, and create a sequel. Confirm the sequel carries the intended character references and that editing the vault entry leaves existing books’ snapshots intact.
5. **Portable data.** Sync an account to a second browser, download a JSON project backup, and import it as a separate project. Confirm the two projects can be edited independently and downloaded files can be opened from the exports library when cloud backup succeeds.
6. **Alternative creation.** Approve an AI plan for each book type and seed a project from a research idea. Verify the manuscript opens with chapter progress and the picture book opens with a storyboard ready for illustration.
7. **Multimedia.** Narrate a chapter or picture-book page, create a video from the book, adjust narration and timing in a scene, and verify playback and download in a supported format.
